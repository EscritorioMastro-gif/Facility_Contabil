/**
 * Monta o manual do cliente (módulo Classificação) em HTML e imprime em PDF.
 *
 *   node montar.mjs           → manual.html + out/manual.pdf
 *
 * As capturas vêm de shots/ (capturar.mjs). Cada <nome>.json diz onde ficam os
 * elementos da tela; as setas e etiquetas são desenhadas a partir dessas
 * posições, então continuam no lugar se a captura for refeita.
 * Medidas em milímetros (página A4 deitada, 297 × 210).
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { paginas } from './conteudo.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
// img/ = capturas já convertidas (JPEG + o .json das posições), feitas por imagens.py
const IMG = process.env.IMG ?? 'img';
const EXT = process.env.EXT ?? 'jpg';
const SHOTS = path.join(AQUI, IMG);
const SAIDA = path.join(AQUI, 'out');

const r2 = (n) => Math.round(n * 100) / 100;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Marcações simples nos textos: **negrito** e `tecla`. */
export const rico = (s) =>
  esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`(.+?)`/g, '<kbd>$1</kbd>');

const capturas = new Map();
async function captura(nome) {
  if (!capturas.has(nome)) capturas.set(nome, JSON.parse(await fs.readFile(path.join(SHOTS, `${nome}.json`), 'utf8')));
  return capturas.get(nome);
}

// --------------------------------------------------------------------------- //
// Ícones (traço, 24×24)
// --------------------------------------------------------------------------- //
const TRACOS = {
  enviar: '<path d="M12 16V4m0 0-4 4m4-4 4 4"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  etiqueta:
    '<path d="M3 5a2 2 0 0 1 2-2h5.6a2 2 0 0 1 1.4.6l8.4 8.4a2 2 0 0 1 0 2.8l-5.6 5.6a2 2 0 0 1-2.8 0L3.6 12A2 2 0 0 1 3 10.6z"/><circle cx="7.6" cy="7.6" r="1.1"/>',
  escudo: '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8 7.5 9.5 4.3-1.5 7.5-4.9 7.5-9.5V6z"/><path d="m9 12 2.2 2.2L15.2 10"/>',
  documento:
    '<path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v4h4"/><path d="m9 14.5 2 2 4-4"/>',
  arquivo: '<path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v4h4"/><path d="M9 13h6M9 16.5h4"/>',
  lampada:
    '<path d="M9.5 18h5M10.5 21h3"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1.1 2l.1.2h4.8l.1-.2c.1-.8.5-1.5 1.1-2A6 6 0 0 0 12 3z"/>',
  alerta: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17.1v.1"/>',
  relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  chave: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8m-3.2 3.2 2.4 2.4M13.6 9.4l2 2"/>',
  celular: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  ajuda: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2 1-1.2 1.9M12 16.9v.1"/>',
  cadeado: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  seta: '<path d="M5 12h14m0 0-5-5m5 5-5 5"/>',
  grafico: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
  historico: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5"/><path d="M3.5 4v4.5H8M12 7.5V12l3 2"/>',
  empresa: '<path d="M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M14 9h5a1 1 0 0 1 1 1v11M3 21h18M8 8h2M8 12h2M8 16h2"/>',
  lixeira: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  pessoas: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c.4-3.4 2.8-5.5 6-5.5s5.6 2.1 6 5.5M16 5.2a3.2 3.2 0 0 1 0 5.6M18 14.9c1.7.8 2.7 2.5 3 5.1"/>',
  raio: '<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>',
};
export const icone = (nome, classe = '') =>
  `<svg class="ico ${classe}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TRACOS[nome] ?? ''}</svg>`;

// --------------------------------------------------------------------------- //
// Figura com setas
// --------------------------------------------------------------------------- //
const LADOS = {
  d: { u: [1, 0], mira: [1, 0.5], tr: 'translate(0,-50%)', ini: [2.9, 0] },
  e: { u: [-1, 0], mira: [0, 0.5], tr: 'translate(-100%,-50%)', ini: [-2.9, 0], inv: true },
  c: { u: [0, -1], mira: [0.5, 0], tr: 'translate(-50%,-100%)', ini: [0, -2.9] },
  b: { u: [0, 1], mira: [0.5, 1], tr: 'translate(-50%,0)', ini: [0, 2.9] },
  ne: { u: [0.707, -0.707], mira: [1, 0], tr: 'translate(0,-100%)', ini: [2.9, -2.9] },
  no: { u: [-0.707, -0.707], mira: [0, 0], tr: 'translate(-100%,-100%)', ini: [-2.9, -2.9], inv: true },
  se: { u: [0.707, 0.707], mira: [1, 1], tr: 'translate(0,0)', ini: [2.9, 2.9] },
  so: { u: [-0.707, 0.707], mira: [0, 1], tr: 'translate(-100%,0)', ini: [-2.9, 2.9], inv: true },
};
/** onde a etiqueta "encaixa" quando o lado é c/b mas ela deve crescer pra um lado só */
const ENCAIXES = {
  ne: { tr: 'translate(0,-100%)', ini: [2.9, -2.9] },
  no: { tr: 'translate(-100%,-100%)', ini: [-2.9, -2.9], inv: true },
  se: { tr: 'translate(0,0)', ini: [2.9, 2.9] },
  so: { tr: 'translate(-100%,0)', ini: [-2.9, 2.9], inv: true },
};

/**
 * figura({ img, larg, altMax, janela, recorte, notas })
 *   img      nome da captura (shots/<img>.png + .json)
 *   larg     largura máxima (mm); altMax: altura máxima (mm), contando a barra do navegador
 *   janela   endereço mostrado numa barra de navegador de enfeite (ou nada)
 *   recorte  { x, y, w, h } em px da captura, ou { alvo, margem } pra recortar em volta de um elemento
 *   notas    [{ n, t, alvo | caixa:[x,y,w,h], lado, dist, mira, dx, dy, enc, realce, folga, seta }]
 */
export async function figura({ img, larg, altMax = 999, janela = null, recorte = null, notas = [], classe = '' }) {
  const cap = await captura(img);
  let rc = { x: 0, y: 0, w: cap.largura, h: cap.altura };
  if (recorte?.alvo) {
    const b = cap.caixas[recorte.alvo];
    if (!b) throw new Error(`${img}: recorte sem o alvo "${recorte.alvo}"`);
    const m = recorte.margem ?? 12;
    const [me, mc, md, mb] = Array.isArray(m) ? m : [m, m, m, m];
    rc = { x: b.x - me, y: b.y - mc, w: b.w + me + md, h: b.h + mc + mb };
  } else if (recorte) {
    rc = { x: recorte.x ?? 0, y: recorte.y ?? 0, w: recorte.w ?? cap.largura - (recorte.x ?? 0), h: recorte.h ?? cap.altura - (recorte.y ?? 0) };
  }
  const barra = janela ? 6.2 : 0;
  let w = larg;
  let h = (w * rc.h) / rc.w;
  if (h + barra > altMax) {
    h = altMax - barra;
    w = (h * rc.w) / rc.h;
  }
  const k = rc.w / w; // px da captura por mm
  const mm = (px) => px / k;

  const linhas = [];
  const realces = [];
  const etiquetas = [];
  for (const nota of notas) {
    const lado = LADOS[nota.lado ?? 'd'];
    if (!lado) throw new Error(`${img}: lado desconhecido "${nota.lado}"`);
    const bruta = nota.caixa ? { x: nota.caixa[0], y: nota.caixa[1], w: nota.caixa[2], h: nota.caixa[3] } : cap.caixas[nota.alvo];
    if (!bruta) throw new Error(`${img}: nota ${nota.n} sem alvo "${nota.alvo}"`);
    const folga = nota.folga ?? 0.9;
    const b = { x: mm(bruta.x - rc.x) - folga, y: mm(bruta.y - rc.y) - folga, w: mm(bruta.w) + 2 * folga, h: mm(bruta.h) + 2 * folga };
    if (nota.realce !== false) {
      realces.push(
        `<rect x="${r2(b.x)}" y="${r2(b.y)}" width="${r2(b.w)}" height="${r2(b.h)}" rx="${nota.raio ?? 1.6}" class="halo"/>` +
          `<rect x="${r2(b.x)}" y="${r2(b.y)}" width="${r2(b.w)}" height="${r2(b.h)}" rx="${nota.raio ?? 1.6}" class="realce${b.w * b.h > 900 ? ' oco' : ''}"/>`,
      );
    }
    let mira = nota.mira ?? lado.mira;
    if (typeof mira === 'number') mira = lado.u[0] !== 0 && lado.u[1] === 0 ? [lado.mira[0], mira] : [mira, lado.mira[1]];
    const px = b.x + b.w * mira[0];
    const py = b.y + b.h * mira[1];
    const [ux, uy] = lado.u;
    const ponta = [px + ux * 0.7, py + uy * 0.7];
    const dist = nota.dist ?? 8;
    const ancora = [px + ux * (0.7 + dist) + (nota.dx ?? 0), py + uy * (0.7 + dist) + (nota.dy ?? 0)];
    const soNumero = !nota.t;
    const enc = nota.enc ? ENCAIXES[nota.enc] : lado;
    const inicio = soNumero ? [ancora[0] + ux * 2.9, ancora[1] + uy * 2.9] : [ancora[0] + enc.ini[0], ancora[1] + enc.ini[1]];

    if (nota.seta !== false) {
      const dx = ponta[0] - inicio[0];
      const dy = ponta[1] - inicio[1];
      const len = Math.hypot(dx, dy) || 1;
      const vx = dx / len;
      const vy = dy / len;
      const C = 2.7; // comprimento da ponta
      const L = 1.3; // meia largura da ponta
      const base = [ponta[0] - vx * C, ponta[1] - vy * C];
      const p1 = [base[0] - vy * L, base[1] + vx * L];
      const p2 = [base[0] + vy * L, base[1] - vx * L];
      const d = `M${r2(inicio[0])} ${r2(inicio[1])}L${r2(base[0] + vx * 0.4)} ${r2(base[1] + vy * 0.4)}`;
      const tri = `${r2(ponta[0])},${r2(ponta[1])} ${r2(p1[0])},${r2(p1[1])} ${r2(p2[0])},${r2(p2[1])}`;
      linhas.push(
        `<path d="${d}" class="halo-seta"/><polygon points="${tri}" class="halo-ponta"/>` +
          `<path d="${d}" class="seta"/><polygon points="${tri}" class="ponta"/>`,
      );
    }
    if (nota.n === '') {
      // só o realce, sem etiqueta
    } else if (soNumero) {
      etiquetas.push(
        `<span class="pil so" style="left:${r2(inicio[0])}mm;top:${r2(inicio[1])}mm;transform:translate(-50%,-50%)"><b>${nota.n}</b></span>`,
      );
    } else {
      etiquetas.push(
        `<span class="pil${enc.inv ? ' inv' : ''}" style="left:${r2(ancora[0])}mm;top:${r2(ancora[1])}mm;transform:${enc.tr}"><b>${nota.n}</b><i>${rico(nota.t)}</i></span>`,
      );
    }
  }

  const estiloImg = `left:${r2(-mm(rc.x))}mm;top:${r2(-mm(rc.y))}mm;width:${r2(mm(cap.largura))}mm;height:${r2(mm(cap.altura))}mm`;
  return (
    `<div class="fig${janela ? ' janela' : ''} ${classe}" style="width:${r2(w)}mm">` +
    (janela
      ? `<div class="barra"><i></i><i></i><i></i><span class="url">${icone('cadeado')}${esc(janela)}</span></div>`
      : '') +
    `<div class="area" style="height:${r2(h)}mm">` +
    `<div class="tela"><img src="${IMG}/${img}.${EXT}" style="${estiloImg}" alt=""></div>` +
    `<svg class="anot" viewBox="0 0 ${r2(w)} ${r2(h)}">${realces.join('')}${linhas.join('')}</svg>` +
    etiquetas.join('') +
    `</div></div>`
  );
}

// --------------------------------------------------------------------------- //
// Peças de texto
// --------------------------------------------------------------------------- //
export const passos = (lista, { inicio = 1, classe = '' } = {}) =>
  `<ol class="passos ${classe}">` +
  lista
    .map(
      (p, i) =>
        `<li><b class="n${p.vazio ? ' vazio' : ''}">${p.n ?? inicio + i}</b><div><h3>${rico(p.t)}</h3>${p.x ? `<p>${rico(p.x)}</p>` : ''}${p.html ?? ''}</div></li>`,
    )
    .join('') +
  `</ol>`;

export const caixa = (tipo, titulo, texto) =>
  `<div class="cx ${tipo}">${icone(tipo === 'alerta' ? 'alerta' : tipo === 'nota' ? 'ajuda' : 'lampada')}<p>${titulo ? `<b>${rico(titulo)}</b> ` : ''}${rico(texto)}</p></div>`;

const ETAPAS = ['Enviar extrato', 'Classificar', 'Salvar e aprovar', 'Contabilidade'];
/** Mini trilha das 4 etapas (igual à do topo das telas do sistema). */
export const trilha = (atual) =>
  `<div class="trilha">` +
  ETAPAS.map((nome, i) => {
    const estado = i < atual ? 'feita' : i === atual ? 'agora' : '';
    return `<span class="et ${estado}"><b>${i < atual ? icone('check') : i + 1}</b>${nome}</span>`;
  }).join('<i></i>') +
  `</div>`;

export const caminho = (...partes) =>
  `<div class="caminho"><span>No menu</span>${partes.map((p) => `<b>${esc(p)}</b>`).join(icone('seta'))}</div>`;

// --------------------------------------------------------------------------- //
// Página
// --------------------------------------------------------------------------- //
function moldura(p, numero, total) {
  if (p.livre) return `<section class="pagina ${p.classe ?? ''}" id="pg-${p.id}">${p.html}</section>`;
  return (
    `<section class="pagina ${p.classe ?? ''}" id="pg-${p.id}">` +
    `<header class="topo"><div class="marca"><span class="fc">FC</span><span>Facility Contábil<em> · Manual do cliente</em></span></div>${p.direita ?? ''}</header>` +
    `<div class="titulo"><p class="olho">${esc(p.olho)}</p><h1>${rico(p.titulo)}</h1>${p.sub ? `<p class="sub">${rico(p.sub)}</p>` : ''}</div>` +
    `<div class="corpo ${p.corpoClasse ?? ''}">${p.html}</div>` +
    `<footer class="rodape"><span>Facility Contábil · Módulo Classificação — manual do cliente</span><span class="pg"><b>${numero}</b> / ${total}</span></footer>` +
    `</section>`
  );
}

const CSS = await fs.readFile(path.join(AQUI, 'manual.css'), 'utf8');

async function montar() {
  const lista = await paginas({ figura, passos, caixa, trilha, caminho, icone, rico });
  const total = lista.length;
  const corpo = lista.map((p, i) => moldura(p, i + 1, total)).join('\n');
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Manual do cliente — Módulo Classificação · Facility Contábil</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Sora:wght@500;600;700;800&display=swap" rel="stylesheet">
<style>
${CSS}
</style>
</head>
<body>
${corpo}
</body>
</html>
`;
  await fs.writeFile(path.join(AQUI, 'manual.html'), html);
  return total;
}

const total = await montar();
await fs.mkdir(SAIDA, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
const avisos = [];
page.on('console', (m) => m.type() === 'error' && avisos.push(m.text()));
page.on('requestfailed', (r) => avisos.push(`falhou: ${r.url()}`));
await page.goto(pathToFileURL(path.join(AQUI, 'manual.html')).href, { waitUntil: 'networkidle' });
await page.evaluate(async () => {
  await document.fonts.ready;
  await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((ok) => ((i.onload = ok), (i.onerror = ok))))));
});
const fontes = await page.evaluate(() => ['600 20px Sora', '500 12px "Plus Jakarta Sans"', '500 10px "JetBrains Mono"'].map((f) => document.fonts.check(f)));
// texto que estourou a caixa (pra conferir sem olhar página por página)
const estouros = await page.evaluate(() => {
  const fora = [];
  document.querySelectorAll('.pagina').forEach((pg, i) => {
    const corpo = pg.querySelector('.corpo');
    if (corpo && corpo.scrollHeight > corpo.clientHeight + 2) fora.push(`pág. ${i + 1}: corpo com ${corpo.scrollHeight - corpo.clientHeight}px a mais`);
    const r = pg.getBoundingClientRect();
    pg.querySelectorAll('.pil').forEach((el) => {
      const b = el.getBoundingClientRect();
      if (b.left < r.left + 4 || b.right > r.right - 4 || b.top < r.top + 4 || b.bottom > r.bottom - 4) fora.push(`pág. ${i + 1}: etiqueta "${el.textContent}" fora da página`);
    });
  });
  return fora;
});
const pdf = path.join(SAIDA, 'manual.pdf');
await page.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true, outline: true, tagged: true });
await browser.close();
const tam = (await fs.stat(pdf)).size;
console.log(`${total} páginas · ${(tam / 1024 / 1024).toFixed(2)} MB · fontes ${fontes.every(Boolean) ? 'ok' : 'FALTANDO ' + JSON.stringify(fontes)}`);
for (const a of [...avisos, ...estouros]) console.log('  ! ' + a);
