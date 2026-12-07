/**
 * Tira as capturas de tela do manual do cliente (módulo Classificação).
 *
 * Abre a tela compilada (FACILITY_DIST = pasta frontend/dist) num Chrome sem
 * janela, com login de CLIENTE de mentira e a API de mentira do mock.mjs —
 * nenhum dado real; da rede só vêm as fontes (Google Fonts). Cada foto vai pra
 * shots/<nome>.png com um <nome>.json ao lado guardando onde ficam os
 * elementos que o manual aponta com setas.
 *
 *   node capturar.mjs               → todos os cenários
 *   node capturar.mjs login inicio  → só esses
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGORA, EMAIL, EMPRESA, LISTA_ENTRADAS, LISTA_SAIDAS, atender, criarBanco } from './mock.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(process.env.FACILITY_DIST ?? path.join(AQUI, '../fc/frontend/dist'));
const SHOTS = path.join(AQUI, 'shots');
const ORIGEM = 'http://localhost:5199';
const DESKTOP = { width: 1280, height: 760 };
const ENTRADA = { width: 1100, height: 680 };
const LARGO = { width: Number(process.env.LARGURA ?? 1440), height: 800 };
const LATERAL = 272; // largura da barra lateral (17rem)
/** valor de teste digitado nos campos de senha das telas de exemplo (aparece como bolinhas) */
const SENHA_EXEMPLO = 'Exemplo-Manual-2026';

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

const existe = (p) =>
  fs.stat(p).then(
    (s) => s.isFile(),
    () => false,
  );

function jwtFalso(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.assinatura-de-exemplo`;
}

/** Sessão do Supabase guardada no navegador (login de cliente de exemplo). */
function sessao({ senhaDefinida = true } = {}) {
  const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365;
  const user = {
    id: '11111111-1111-4111-8111-111111111111',
    aud: 'authenticated',
    role: 'authenticated',
    email: EMAIL,
    email_confirmed_at: '2026-08-01T12:00:00Z',
    phone: '',
    confirmed_at: '2026-08-01T12:00:00Z',
    last_sign_in_at: '2026-11-24T13:00:00Z',
    app_metadata: { provider: 'email', providers: ['email'], papel: 'cliente' },
    user_metadata: senhaDefinida ? { senha_definida: true } : {},
    identities: [],
    created_at: '2026-08-01T12:00:00Z',
    updated_at: '2026-08-01T12:00:00Z',
    is_anonymous: false,
  };
  return {
    access_token: jwtFalso({ sub: user.id, exp, email: EMAIL, role: 'authenticated', app_metadata: user.app_metadata }),
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: exp,
    refresh_token: 'renovacao-de-exemplo',
    user,
  };
}

async function rotear(context, db) {
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    try {
      if (url.origin === ORIGEM) {
        if (url.pathname.startsWith('/api/')) {
          let corpo = {};
          if ((req.headers()['content-type'] ?? '').includes('application/json')) corpo = req.postDataJSON() ?? {};
          const r = atender(db, req.method(), url, corpo);
          return route.fulfill({
            status: r.status,
            contentType: 'application/json',
            body: r.body === null ? '' : JSON.stringify(r.body),
          });
        }
        let arq = path.join(DIST, decodeURIComponent(url.pathname));
        if (url.pathname === '/' || !(await existe(arq))) arq = path.join(DIST, 'index.html');
        return route.fulfill({
          status: 200,
          contentType: TIPOS[path.extname(arq)] ?? 'application/octet-stream',
          body: await fs.readFile(arq),
        });
      }
      if (url.hostname.endsWith('supabase.co')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      }
      if (/(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return route.continue();
      return route.abort();
    } catch (e) {
      console.error('  [rota]', url.href, e.message);
      return route.abort();
    }
  });
}

async function abrir(browser, { vp = DESKTOP, login = sessao(), db = criarBanco(), porPagina = '10', movel = false } = {}) {
  const context = await browser.newContext({
    viewport: vp,
    deviceScaleFactor: 2,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    isMobile: movel,
    hasTouch: movel,
  });
  await rotear(context, db);
  await context.addInitScript(
    ([s, n]) => {
      if (s) localStorage.setItem('sb-exemplo-auth-token', s);
      if (n) localStorage.setItem('itens-por-pagina:classificacao', n);
    },
    [login ? JSON.stringify(login) : null, porPagina],
  );
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2026-11-24T10:20:00-03:00'));
  page.on('pageerror', (e) => console.error('  [erro na página]', e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) console.error('  [console]', m.text());
  });
  return { context, page, db };
}

const r1 = (n) => Math.round(n * 10) / 10;
const unir = (a, b) => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};

/** alvo: seletor (1º que casar) | Locator | { todos: seletor } | lista de alvos (une as caixas) */
async function caixaDe(page, alvo) {
  if (Array.isArray(alvo)) {
    let u = null;
    for (const a of alvo) {
      const b = await caixaDe(page, a);
      if (b) u = u ? unir(u, b) : b;
    }
    return u;
  }
  if (alvo && typeof alvo === 'object' && 'todos' in alvo) {
    const loc = page.locator(alvo.todos);
    const lista = [];
    for (let i = 0; i < (await loc.count()); i++) lista.push(loc.nth(i));
    return caixaDe(page, lista);
  }
  const loc = typeof alvo === 'string' ? page.locator(alvo).first() : alvo;
  if (!(await loc.count())) return null;
  return loc.boundingBox();
}

/** Recorte = caixa que envolve os alvos + margem, preso dentro da janela. */
async function recorte(page, alvos, margem = 18) {
  const b = await caixaDe(page, alvos);
  if (!b) throw new Error('recorte sem alvo');
  const vp = page.viewportSize();
  const x = Math.max(0, Math.floor(b.x - margem));
  const y = Math.max(0, Math.floor(b.y - margem));
  return {
    x,
    y,
    width: Math.min(vp.width, Math.ceil(b.x + b.width + margem)) - x,
    height: Math.min(vp.height, Math.ceil(b.y + b.height + margem)) - y,
  };
}

/** Só a coluna do conteúdo (sem a barra lateral), da altura pedida. */
const conteudo = (page, { y = 0, altura } = {}) => {
  const vp = page.viewportSize();
  return { x: LATERAL, y, width: vp.width - LATERAL, height: (altura ?? vp.height) - y };
};

async function assentar(page, ms = 450) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(ms);
}

async function foto(page, nome, { clip, alvos = {}, espera = 450 } = {}) {
  await assentar(page, espera);
  const vp = page.viewportSize();
  let rect = typeof clip === 'function' ? await clip(page) : clip;
  rect = rect ?? { x: 0, y: 0, width: vp.width, height: vp.height };
  rect = { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
  const caixas = {};
  for (const [chave, alvo] of Object.entries(alvos)) {
    const b = await caixaDe(page, alvo);
    if (!b) {
      console.warn(`  ! alvo não encontrado: ${nome}.${chave}`);
      continue;
    }
    caixas[chave] = { x: r1(b.x - rect.x), y: r1(b.y - rect.y), w: r1(b.width), h: r1(b.height) };
  }
  await page.screenshot({ path: path.join(SHOTS, `${nome}.png`), clip: rect, animations: 'disabled', caret: 'hide' });
  await fs.writeFile(
    path.join(SHOTS, `${nome}.json`),
    JSON.stringify({ nome, largura: rect.width, altura: rect.height, caixas }, null, 2),
  );
  console.log(`✓ ${nome}  ${rect.width}×${rect.height}`);
}

/** Estica a janela até caber a página inteira (pra fotografar telas compridas). */
async function janelaInteira(page) {
  const h = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: page.viewportSize().width, height: Math.min(h, 5000) });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(250);
  return h;
}

/** Rola até o elemento ficar `folga` px abaixo da barra do topo. */
async function rolarAte(page, seletor, folga = 16) {
  await page.evaluate(
    ([s, f]) => {
      const el = document.querySelector(s);
      if (!el) return;
      const y = el.getBoundingClientRect().top + window.scrollY - 57 - f;
      window.scrollTo(0, Math.max(0, y));
    },
    [seletor, folga],
  );
  await page.waitForTimeout(200);
}

const MENU = (href, n = 0) => `aside a[href="${href}"] >> nth=${n}`;
const escolher = (page, n, rotulo) =>
  page.selectOption(`select[aria-label="Classificação do lançamento ${n}"]`, { label: rotulo });

// --------------------------------------------------------------------------- //
// Cenários
// --------------------------------------------------------------------------- //
const cenarios = {
  /** Primeiro acesso: link do convite → criar a senha. */
  async senha(browser) {
    const { context, page } = await abrir(browser, { vp: ENTRADA, login: sessao({ senhaDefinida: false }) });
    await page.goto(`${ORIGEM}/`);
    await page.waitForSelector('text=Crie sua senha');
    await page.fill('#senha', SENHA_EXEMPLO);
    await page.fill('#confirma', SENHA_EXEMPLO);
    await page.locator('h1').click();
    await foto(page, 'senha', {
      alvos: {
        cartao: 'div.card',
        email: `span:has-text("${EMAIL}")`,
        senha: '#senha',
        confirma: '#confirma',
        salvar: 'button[type=submit]',
      },
    });
    await context.close();
  },

  /** Entrar. */
  async login(browser) {
    const { context, page } = await abrir(browser, { vp: ENTRADA, login: null });
    await page.goto(`${ORIGEM}/login`);
    await page.waitForSelector('h1:has-text("Entrar")');
    await page.fill('#email', EMAIL);
    await page.fill('#password', SENHA_EXEMPLO);
    await page.locator('h1').click();
    await foto(page, 'login', {
      alvos: {
        cartao: 'div.card',
        email: '#email',
        senha: '#password',
        entrar: 'button[type=submit]',
        esqueci: 'button:has-text("Esqueci minha senha")',
      },
    });
    await context.close();
  },

  /** Tela inicial do cliente, com o menu da Classificação aberto. */
  async inicio(browser) {
    const { context, page } = await abrir(browser, { vp: { width: 1280, height: 850 } });
    await page.goto(`${ORIGEM}/`);
    await page.waitForSelector('text=Por onde começar');
    await page.click('aside button[aria-label="Mostrar as telas de Classificação"]');
    await page.mouse.move(700, 500);
    await foto(page, 'inicio', {
      alvos: {
        menu: 'aside nav > div:has(a[href="/classificacao/dashboard"])',
        trancados: { todos: 'aside [aria-disabled="true"]' },
        botao: 'main a.btn-primary:has-text("Classificar extrato")',
        dashboard: 'main a.btn-ghost:has-text("Ver dashboard")',
        cartao: 'main article:has-text("Abrir Classificação")',
        cartoesTrancados: { todos: 'main article:has-text("área do escritório")' },
        sair: 'aside button[aria-label="Sair do sistema"]',
        conta: 'aside div.border-t',
        inicio: MENU('/', 1),
      },
    });
    await context.close();
  },

  /** Minhas classificações: lista vazia → janela da lista geral → lista pronta. */
  async lista(browser) {
    const db = criarBanco({ listaSaidas: [], listaEntradas: [] });
    const { context, page } = await abrir(browser, { db });
    await page.goto(`${ORIGEM}/classificacao/categorias`);
    await page.waitForSelector('h1:has-text("Minhas classificações")');
    await page.waitForSelector('text=Nenhuma classificação ainda');
    const addSaidas = 'button:has-text("Adicionar classificações de saídas")';
    const addEntradas = 'button:has-text("Adicionar classificações de entradas")';
    // a janela inteira, com o menu lateral (o manual aponta o caminho no menu);
    // mais baixa que o normal pra sobrar lugar pra explicação embaixo da figura
    await page.setViewportSize({ width: DESKTOP.width, height: 620 });
    await page.mouse.move(700, 600);
    await foto(page, 'lista-vazia', {
      alvos: {
        menu: MENU('/classificacao/categorias'),
        empresa: 'select[aria-label="Empresa"]',
        addSaidas,
        addEntradas,
      },
    });
    await page.setViewportSize(DESKTOP);

    await page.click(addSaidas);
    const janela = page.locator('[role=dialog]');
    await janela.waitFor();
    for (const nome of LISTA_SAIDAS) await janela.locator('label', { hasText: nome }).locator('input').check();
    await janela.locator('ul').evaluate((ul) => (ul.scrollTop = 0));
    await page.mouse.move(40, 700);
    await foto(page, 'lista-janela', {
      clip: (p) => recorte(p, '[role=dialog]', 26),
      alvos: {
        janela: '[role=dialog]',
        busca: '[role=dialog] input[type=search]',
        todas: '[role=dialog] button:has-text("Marcar todas")',
        item: janela.locator('label', { hasText: 'ALUGUEL' }),
        lista: '[role=dialog] ul',
        adicionar: '[role=dialog] button.btn-primary',
      },
    });
    await janela.locator('button.btn-primary').click();
    await janela.waitFor({ state: 'detached' });

    await page.click(addEntradas);
    await janela.waitFor();
    for (const nome of LISTA_ENTRADAS) await janela.locator('label', { hasText: nome }).locator('input').check();
    await janela.locator('button.btn-primary').click();
    await janela.waitFor({ state: 'detached' });
    await page.waitForSelector('text=TELEFONE E INTERNET');
    await page.mouse.move(700, 740);
    await janelaInteira(page);
    await foto(page, 'lista-pronta', {
      clip: async (p) => {
        const b = await caixaDe(p, { todos: 'main .card' });
        return conteudo(p, { altura: Math.ceil(b.y + b.height + 28) });
      },
      alvos: {
        menu: MENU('/classificacao/categorias'),
        addSaidas,
        addEntradas,
        saidas: 'main .card:has-text("Saídas")',
        entradas: 'main .card:has-text("Entradas")',
        remover: 'main .card:has-text("Saídas") button:has-text("remover")',
      },
    });
    await context.close();
  },

  /** Enviar o extrato → classificar → salvar e aprovar → aprovado. */
  async classificar(browser) {
    const { context, page } = await abrir(browser);
    await page.goto(`${ORIGEM}/classificacao`);
    await page.waitForSelector('h1:has-text("Classificar extrato")');
    const empresa = 'select[aria-label="Empresa"]';
    await page.waitForSelector(`${empresa} option:has-text("EMPRESA EXEMPLO")`, { state: 'attached' });
    await page.selectOption(empresa, { label: EMPRESA.razao_social });
    await page.mouse.move(700, 740);
    const alvosEnvio = {
      menu: MENU('/classificacao', 1),
      etapas: 'nav[aria-label="Etapas"]',
      empresa,
      arquivo: 'form [role=button]',
      ler: 'form button[type=submit]',
      ajuda: 'main aside',
      formulario: 'main form',
    };
    await foto(page, 'enviar-vazio', { alvos: alvosEnvio });

    await page.setInputFiles('form input[type=file]', {
      name: 'extrato-outubro-2026.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.alloc(184 * 1024, 32),
    });
    await page.waitForSelector('#pdf-senha-c');
    await janelaInteira(page);
    await foto(page, 'enviar-pronto', {
      clip: async (p) => {
        const b = await caixaDe(p, 'main form');
        return conteudo(p, { altura: Math.ceil(b.y + b.height + 28) });
      },
      alvos: { ...alvosEnvio, senhaPdf: '#pdf-senha-c' },
    });
    await page.setViewportSize(DESKTOP);

    await page.click('form button[type=submit]');
    await page.waitForURL('**/classificacao/revisao/**');
    await page.waitForSelector('h1:has-text("Classificar lançamentos")');
    await page.waitForSelector('select[aria-label="Classificação do lançamento 1"]');

    // ---- visão geral da tela (topo)
    const filtros = '[role=group][aria-label="Filtrar lançamentos"]';
    const barra = 'div.sticky.bottom-2';
    const salvar = 'button[aria-label="Salvar e aprovar"]';
    await janelaInteira(page);
    await foto(page, 'revisao-topo', {
      clip: async (p) => {
        const b = await caixaDe(p, 'main .card:has-text("Ações em massa")');
        return conteudo(p, { altura: Math.ceil(b.y + b.height + 24) });
      },
      alvos: {
        etapas: 'nav[aria-label="Etapas"]',
        voltar: 'button:has-text("Voltar")',
        dica: 'main p.alert-info',
        resumo: 'main .card:has-text("Período")',
        progresso: 'main .card:has([role=progressbar])',
        memoria: 'main p.alert:has-text("pela memória")',
        massa: 'main .card:has-text("Ações em massa")',
        addSaidas: 'button:has-text("Adicionar classificações de saídas")',
        preencher: 'button:has-text("Preencher pela memória")',
        emMassa: 'main .card:has-text("Ações em massa") div.border-t',
      },
    });
    await page.setViewportSize(DESKTOP);

    // ---- a tabela, como chega (pendentes com borda amarela)
    await rolarAte(page, filtros);
    const alvosTabela = () => ({
      filtros,
      atalhos: 'main p:has-text("Digite as primeiras letras")',
      paginacao: 'main div:has(> span:has-text("lançamentos")) >> nth=0',
      cabecalho: 'main table thead',
      pendente: 'select[aria-label="Classificação do lançamento 3"]',
      linhaPendente: 'main table tbody tr >> nth=2',
      seloMemoria: 'main table span.chip:has-text("memória")',
      seloSugestao: 'main table span.chip:has-text("sugestão")',
      linhaSugestao: 'main table tbody tr:has(span.chip:has-text("sugestão"))',
      barra,
      salvar,
    });
    await page.mouse.move(790, 28);
    await foto(page, 'tabela-inicio', { clip: (p) => conteudo(p), alvos: alvosTabela() });

    // ---- classifica uma linha: as iguais vão junto
    await escolher(page, 3, 'FORNECEDORES');
    await page.waitForSelector('text=Também classifiquei');
    await rolarAte(page, filtros);
    await foto(page, 'tabela-iguais', {
      clip: (p) => conteudo(p),
      alvos: {
        filtros,
        aviso: 'main [role=status]:has-text("Também classifiquei")',
        desfazer: 'main button:has-text("desfazer")',
        escolhida: 'select[aria-label="Classificação do lançamento 3"]',
        igual: 'select[aria-label="Classificação do lançamento 6"]',
        barra,
        salvar,
      },
    });

    // ---- termina de classificar (saídas da 1ª e da 2ª página, depois a entrada)
    await escolher(page, 5, 'ENERGIA ELÉTRICA');
    await escolher(page, 7, 'ÁGUA E ESGOTO');
    await escolher(page, 9, 'TELEFONE E INTERNET');
    await page.locator('button[title="Próxima página"]').first().click();
    await page.waitForSelector('select[aria-label="Classificação do lançamento 13"]');
    await escolher(page, 13, 'COMBUSTÍVEL');
    await escolher(page, 14, 'FORNECEDORES');
    await page.click(`${filtros} button:has-text("Entradas")`);
    await page.waitForSelector('select[aria-label="Classificação do lançamento 8"]');
    await escolher(page, 8, 'RECEBIMENTO DE CLIENTES');
    await page.click(`${filtros} button:has-text("Saídas")`);
    await page.waitForSelector('select[aria-label="Classificação do lançamento 3"]');
    await page.locator('main button:has-text("fechar")').click().catch(() => {});
    await rolarAte(page, filtros);
    await page.mouse.move(790, 28);
    await foto(page, 'tabela-pronta', {
      clip: (p) => conteudo(p),
      alvos: { filtros, barra, salvar, status: `${barra} span.font-semibold`, descartar: 'button:has-text("Descartar")' },
    });

    // ---- janela "Salvar e aprovar"
    await page.click(salvar);
    const janela = '[role=dialog]';
    await page.waitForSelector(janela);
    await page.mouse.move(40, 740);
    await foto(page, 'aprovar-janela', {
      clip: (p) => recorte(p, janela, 26),
      alvos: {
        janela,
        declaracao: `${janela} p.rounded-xl`,
        memoria: `${janela} p:has-text("vieram da memória")`,
        registro: `${janela} p:has-text("fica registrado")`,
        confirmar: `${janela} button.btn-primary`,
        cancelar: `${janela} button:has-text("Cancelar")`,
      },
    });

    // ---- aprovado
    await page.click(`${janela} button.btn-primary`);
    await page.waitForSelector('text=Classificações aprovadas');
    await page.waitForSelector('main table span.chip:has-text("aprovado")');
    await rolarAte(page, filtros);
    await page.mouse.move(790, 28);
    await foto(page, 'aprovado-tabela', {
      espera: 250,
      clip: (p) => conteudo(p),
      alvos: {
        filtros,
        selo: 'main table span.chip:has-text("aprovado")',
        barra,
        salvar,
        aviso: 'div[aria-live=polite] [role=status]',
      },
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('details summary').click();
    await page.waitForSelector('details table');
    await page.waitForTimeout(4600); // o aviso flutuante some sozinho
    await foto(page, 'aprovado-topo', {
      clip: (p) => conteudo(p),
      alvos: {
        etapas: 'nav[aria-label="Etapas"]',
        aprovado: 'main p.alert-success',
        aprovacoes: 'main details',
        resumo: 'main .card:has-text("Período")',
        progresso: 'main .card:has([role=progressbar])',
      },
    });
    await context.close();
  },

  /** Histórico da classificação. */
  async historico(browser) {
    const db = criarBanco();
    db.criarResumo({
      id: 'd0000000-0000-4000-8000-000000000010',
      arquivo: 'extrato-outubro-2026.pdf',
      mes: '2026-10',
      qtd: 28,
      entradas: 39874.3,
      saidas: 39257.2,
      status: 'classificacao',
      criado: '2026-11-24T10:02:00-03:00',
      aprovacao: { em: AGORA, qtd: 28, pendentes: 0 },
    });
    db.criarResumo({
      id: 'd0000000-0000-4000-8000-000000000011',
      arquivo: 'extrato-novembro-2026.pdf',
      mes: '2026-11',
      ate: '2026-11-20',
      qtd: 19,
      entradas: 24310.0,
      saidas: 21877.4,
      status: 'classificacao',
      criado: '2026-11-24T10:40:00-03:00',
      aprovacao: null,
    });
    // janela inteira (com o menu lateral e o rodapé dele), na altura da lista
    const { context, page } = await abrir(browser, { db, vp: { width: LARGO.width, height: 760 } });
    await page.goto(`${ORIGEM}/classificacao/historico`);
    await page.waitForSelector('h1:has-text("Histórico da classificação")');
    await page.waitForSelector('text=extrato-agosto-2026.ofx');
    await page.mouse.move(700, 740);
    const linha = (n) => `main table tbody tr:nth-child(${n + 1})`;
    await foto(page, 'historico', {
      alvos: {
        menu: MENU('/classificacao/historico'),
        novo: 'main a.btn-primary',
        filtro: 'select[aria-label="Filtrar por cliente"]',
        tabela: 'main table',
        statusAberto: `${linha(0)} span.chip-dot`,
        faltaAprovar: `${linha(0)} td:nth-child(6) span`,
        aprovado: `${linha(1)} span.chip-green:has-text("aprovado")`,
        enviado: `${linha(2)} span.chip-dot`,
        classificar: `${linha(0)} a.link`,
        abrir: `${linha(2)} a.link`,
        excluir: `${linha(0)} button.link-danger`,
        colStatus: 'main table th:has-text("Status")',
        colAprovacao: 'main table th:has-text("Aprovação do cliente")',
      },
    });
    await context.close();
  },

  /** Dashboard: receitas e despesas por classificação. */
  async dashboard(browser) {
    const { context, page } = await abrir(browser, { vp: LARGO });
    const W = LARGO.width;
    await page.goto(`${ORIGEM}/classificacao/dashboard`);
    await page.waitForSelector('text=Receitas x despesas por mês');
    await janelaInteira(page);
    await page.waitForSelector('[aria-label^="Mapa de árvore"] > div');
    await page.mouse.move(700, 5);
    const bloco = (titulo) => `main div.space-y-3:has(> h2:has-text("${titulo}"))`;
    const ate = (seletor, folga = 24) => async (p) => {
      const b = await caixaDe(p, seletor);
      return Math.ceil(b.y + b.height + folga);
    };
    const filtros = 'main .card:has(input[type=month])';
    const numeros = 'main div.grid:has(> div:has-text("Receitas no período"))';
    const alvos = {
      menu: MENU('/classificacao/dashboard'),
      filtros,
      empresa: 'main select',
      periodo: { todos: 'main input[type=month]' },
      numeros,
      semClassificacao: 'main div.card:has-text("Sem classificação")',
      resultado: 'main div.card:has(p:has-text("Resultado"))',
      roscas: bloco('Por classificação'),
      mapa: bloco('Todas as classificações'),
      tabelas: bloco('Detalhe do período'),
      copiar: 'main button:has-text("Copiar tabela para o Excel")',
      porMes: 'main .card:has-text("Receitas x despesas por mês")',
    };
    const fimRoscas = await ate(bloco('Por classificação'))(page);
    // janela da altura do trecho fotografado: o menu lateral sai inteiro, com o rodapé
    await page.setViewportSize({ width: W, height: fimRoscas });
    await page.evaluate(() => window.scrollTo(0, 0));
    await foto(page, 'dash-topo', { alvos });
    await janelaInteira(page);
    await page.mouse.move(700, 5);
    const fim = await page.evaluate(() => document.documentElement.scrollHeight);
    const topoTabelas = (await caixaDe(page, bloco('Detalhe do período'))).y - 20;
    await foto(page, 'dash-tabelas', {
      clip: () => ({ x: LATERAL, y: topoTabelas, width: W - LATERAL, height: fim - topoTabelas }),
      alvos,
    });
    await context.close();
  },

  /** Avisos: retiradas acima de R$ 50 mil e extrato recusado/para conferir. */
  async avisos(browser) {
    // retiradas
    {
      const db = criarBanco({ listaSaidas: [...LISTA_SAIDAS, 'DISTRIBUIÇÃO DE LUCROS'] });
      const st = db.extratoRetiradas();
      const { context, page } = await abrir(browser, { db, vp: { width: 960, height: 760 } });
      await page.goto(`${ORIGEM}/classificacao/revisao/${st.id}`);
      await page.waitForSelector('[role=alert]:has-text("Retiradas de")');
      await foto(page, 'aviso-retiradas', {
        clip: (p) => recorte(p, '[role=alert]:has-text("Retiradas de")', 14),
        alvos: { aviso: '[role=alert]:has-text("Retiradas de")' },
      });
      await context.close();
    }

    const enviar = async (nome, resposta, depois) => {
      const db = criarBanco();
      db.proximoEnvio = resposta;
      const { context, page } = await abrir(browser, { db });
      await page.goto(`${ORIGEM}/classificacao`);
      const empresa = 'select[aria-label="Empresa"]';
      await page.waitForSelector(`${empresa} option:has-text("EMPRESA EXEMPLO")`, { state: 'attached' });
      await page.selectOption(empresa, { label: EMPRESA.razao_social });
      await page.setInputFiles('form input[type=file]', {
        name: 'extrato-outubro-2026.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.alloc(184 * 1024, 32),
      });
      await page.click('form button[type=submit]');
      await page.waitForSelector('form .alert');
      if (depois) await depois(page);
      await janelaInteira(page);
      await page.mouse.move(700, 5);
      await foto(page, nome, {
        clip: (p) => recorte(p, 'form .alert', 14),
        alvos: { aviso: 'form .alert' },
      });
      await context.close();
    };

    await enviar('aviso-repetido', {
      status: 409,
      body: {
        error:
          'Esse extrato já foi importado: "extrato-outubro-2026.pdf", de 01/10/2026 a 31/10/2026, em 03/11/2026 ' +
          '(módulo Classificação), com os mesmos lançamentos. Para trocar esse extrato, exclua-o (ou use Reimportar nele) antes de importar de novo.',
        details: {
          code: 'extrato_duplicado',
          statement_id: 'd0000000-0000-4000-8000-000000000010',
          client_id: EMPRESA.id,
          status: 'classificacao',
          origem_modulo: 'classificacao',
        },
      },
    });

    await enviar(
      'aviso-confirmar',
      {
        status: 409,
        body: {
          error: 'conferir',
          details: {
            code: 'conferir_extrato',
            travas: [
              {
                tipo: 'confirmar_empresa',
                empresa: { id: EMPRESA.id, razao_social: EMPRESA.razao_social },
                mensagem: `Não consegui ler neste extrato o CNPJ do titular nem o número da conta. Confirme que ele é da ${EMPRESA.razao_social}.`,
              },
            ],
          },
        },
      },
      async (page) => {
        await page.locator('form .alert label input').check();
      },
    );

    await enviar('aviso-outra-empresa', {
      status: 409,
      body: {
        error: 'conferir',
        details: {
          code: 'conferir_extrato',
          travas: [
            {
              tipo: 'outra_empresa',
              por: 'titular',
              empresa: null,
              pode_liberar: false,
              mensagem: `O CNPJ/CPF deste extrato (98.765.432/0001-10) não é o da ${EMPRESA.razao_social}. Confira se escolheu a empresa certa.`,
            },
          ],
        },
      },
    });
  },

  /** No celular: o menu aberto. */
  async celular(browser) {
    // janela estreita (sem emular toque): o leiaute de celular é o mesmo
    const { context, page } = await abrir(browser, { vp: { width: 390, height: 760 } });
    await page.goto(`${ORIGEM}/`);
    await page.waitForSelector('text=Por onde começar');
    await assentar(page, 400);
    await page.click('button[aria-label="Abrir menu"]');
    const gaveta = page.locator('div.fixed.inset-0.z-40');
    await gaveta.locator('nav[aria-label="Módulos"]').waitFor();
    // espera a gaveta terminar de deslizar ANTES de mexer nela: um clique no meio
    // da animação faz o navegador rolar o menu pra "achar" o botão e a foto sai torta
    await page.waitForTimeout(600);
    await gaveta
      .locator('button[aria-label="Mostrar as telas de Classificação"]')
      .evaluate((el) => el.click())
      .catch(() => {});
    await gaveta.locator('a[href="/classificacao/dashboard"]').waitFor();
    await gaveta.evaluate((raiz) => {
      for (const el of [raiz, ...raiz.querySelectorAll('*')]) {
        if (el.scrollLeft) el.scrollLeft = 0;
        if (el.scrollTop) el.scrollTop = 0;
      }
    });
    await page.waitForTimeout(400);
    const marca = await caixaDe(page, gaveta.locator('a[href="/"]').first());
    if (!marca || marca.x < 0 || marca.y < 0) throw new Error('o menu do celular saiu deslocado na foto');
    await foto(page, 'cel-menu', {
      alvos: { menu: 'div.fixed nav > div:has(a[href="/classificacao/dashboard"])', fechar: 'button[aria-label="Fechar menu"]' },
    });
    await context.close();
  },
};

if (!(await existe(path.join(DIST, 'index.html')))) {
  console.error(`Não achei a tela compilada em ${DIST}.
Compile o frontend (npx vite build) e aponte FACILITY_DIST para a pasta dist — ver LEIA-ME.md.`);
  process.exit(1);
}
const pedidos = process.argv.slice(2);
const lista = pedidos.length ? pedidos : Object.keys(cenarios);
await fs.mkdir(SHOTS, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
let falhas = 0;
for (const nome of lista) {
  if (!cenarios[nome]) {
    console.error(`cenário desconhecido: ${nome}`);
    continue;
  }
  console.log(`— ${nome}`);
  try {
    await cenarios[nome](browser);
  } catch (e) {
    falhas++;
    console.error(`✗ ${nome}: ${e.message.split('\n')[0]}`);
  }
}
await browser.close();
process.exit(falhas ? 1 : 0);
