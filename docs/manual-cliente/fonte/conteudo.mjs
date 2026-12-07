/**
 * Conteúdo do manual do cliente — módulo Classificação.
 * Cada página: textos curtos + a captura com as setas (ver figura() em montar.mjs).
 * {{pg:id}} vira o número da página com aquele id.
 */
const SITE = 'facility-contabil-mastro.onrender.com';
/** o endereço como link clicável no PDF */
const LINK = `<a href="https://${SITE}">${SITE}</a>`;
const FIG = 200; // largura da coluna da figura (mm)
const ALT = 150; // altura útil do corpo da página (mm)

export async function paginas({ figura, passos, caixa, trilha, caminho, icone, rico }) {
  const lista = [];
  const pagina = (p) => lista.push(p);
  const lado = (...partes) => `<aside class="lado">${partes.join('')}</aside>`;
  const figs = (...partes) => `<div class="figs">${partes.join('')}</div>`;

  // ------------------------------------------------------------------- capa
  pagina({
    id: 'capa',
    livre: true,
    classe: 'capa',
    html:
      `<div class="capa-esq">` +
      `<div class="marca-g"><span class="fc">FC</span><div><b>Facility Contábil</b><small>MANUAL DO CLIENTE</small></div></div>` +
      `<div class="capa-txt"><p class="olho">Passo a passo com imagens</p>` +
      `<h1>Módulo <br><span>Classificação</span></h1>` +
      `<p class="capa-sub">Como enviar o extrato do banco, classificar os lançamentos e aprovar o mês.</p>` +
      `<ul class="capa-etapas"><li><b>1</b>Enviar o extrato</li><li><b>2</b>Classificar</li><li><b>3</b>Salvar e aprovar</li></ul></div>` +
      `<p class="capa-rod">Versão de novembro de 2026</p>` +
      `</div>` +
      `<div class="capa-dir">` +
      (await figura({ img: 'inicio', larg: 236, janela: SITE, classe: 'f1' })) +
      (await figura({ img: 'aprovar-janela', larg: 88, recorte: { alvo: 'janela', margem: 0 }, classe: 'f2' })) +
      `</div>`,
  });

  // ----------------------------------------------------------------- resumo
  const etapa = (n, ico, titulo, texto, quem, classe = '') =>
    `<div class="etapa ${classe}"><div class="cab"><span class="num">${n}</span><span class="bola">${icone(ico)}</span></div>` +
    `<h3>${titulo}</h3><p>${rico(texto)}</p><span class="quem">${quem}</span></div>`;
  const item = (ico, texto, id) =>
    `<li>${icone(ico)}<span>${rico(texto)}</span>${id ? `<a class="pgn" href="#pg-${id}">pág. {{pg:${id}}}</a>` : ''}</li>`;
  pagina({
    id: 'resumo',
    olho: 'Visão geral',
    titulo: 'Como funciona, em **4 etapas**',
    sub: 'Todo mês você repete as etapas 1 a 3. O sistema lembra o que você já classificou — cada mês fica mais rápido.',
    corpoClasse: 'um',
    html:
      `<div class="fluxo">` +
      [
        etapa(1, 'enviar', 'Enviar o extrato', 'Envie o extrato do banco do mês, em arquivo (PDF, OFX, CSV, XLS ou XLSX).', 'Você'),
        etapa(2, 'etiqueta', 'Classificar', 'Diga o que é cada lançamento: água, energia, fornecedores, recebimento de clientes…', 'Você'),
        etapa(3, 'escudo', 'Salvar e aprovar', 'Confira e aprove. Fica registrado quem aprovou, o dia e a hora.', 'Você'),
        etapa(4, 'documento', 'Contabilidade', 'O escritório recebe tudo classificado e faz a contabilidade.', 'Escritório', 'escritorio'),
      ].join(`<span class="vai">${icone('seta')}</span>`) +
      `</div>` +
      `<div class="trio">` +
      `<div class="bloco"><h4>${icone('chave')}Só na primeira vez</h4><ul>` +
      item('check', '**Crie sua senha** pelo link do e-mail de convite', 'senha') +
      item('check', '**Monte sua lista** de classificações', 'lista') +
      `</ul></div>` +
      `<div class="bloco"><h4>${icone('arquivo')}Tenha em mãos</h4><ul>` +
      item('email', 'Seu **e-mail de acesso** e a senha') +
      item('arquivo', 'O **extrato do mês**, baixado do site ou app do banco') +
      item('cadeado', 'A **senha do PDF**, se o banco protege o arquivo') +
      `</ul></div>` +
      `<div class="bloco escuro"><h4>${icone('raio')}Onde acessar</h4>` +
      `<strong class="site">${LINK}</strong>` +
      `<p>Abra no navegador do computador (Chrome, Edge…) ou do celular. Vale salvar nos favoritos.</p></div>` +
      `</div>` +
      `<div class="indice"><p class="rotulo">Neste manual</p><ol>` +
      [
        ['Primeiro acesso', 'senha'],
        ['Tela inicial', 'inicio'],
        ['Lista de classificações', 'lista'],
        ['Enviar o extrato', 'enviar'],
        ['Classificar', 'tela'],
        ['Salvar e aprovar', 'aprovar'],
        ['Histórico', 'historico'],
        ['Dashboard', 'dashboard'],
        ['Avisos', 'avisos'],
        ['Dúvidas rápidas', 'duvidas'],
      ]
        .map(([nome, id]) => `<li><a href="#pg-${id}"><b>{{pg:${id}}}</b><span>${nome}</span></a></li>`)
        .join('') +
      `</ol></div>`,
  });

  // ------------------------------------------------------------ criar senha
  pagina({
    id: 'senha',
    olho: 'Primeiro acesso',
    titulo: 'Crie a sua **senha**',
    sub: 'O escritório libera o seu acesso e você recebe um e-mail de convite. É só uma vez.',
    html:
      figs(
        await figura({
          img: 'senha',
          larg: FIG,
          altMax: ALT,
          janela: `${SITE}/definir-senha`,
          notas: [
            { n: 2, t: 'Crie sua senha', alvo: 'senha', lado: 'e', dist: 7 },
            { n: 3, t: 'Repita a senha', alvo: 'confirma', lado: 'e', dist: 7 },
            { n: 4, t: 'Salve e entre', alvo: 'salvar', lado: 'e', dist: 7 },
          ],
        }),
      ) +
      lado(
        passos([
          { n: 1, vazio: true, t: 'Abra o e-mail de convite', x: 'Clique no link que chegou no seu e-mail. Ele abre esta tela.' },
          { n: 2, t: 'Crie sua senha', x: 'Pelo menos 8 caracteres. A barrinha mostra se ela está forte.' },
          { n: 3, t: 'Repita a senha', x: 'Para conferir que digitou certo.' },
          { n: 4, t: 'Salve e entre', x: 'Clique em **Salvar senha e entrar**. Pronto, você já está no sistema.' },
        ]),
        caixa('dica', '', 'Só você conhece a senha. O escritório não tem acesso a ela.'),
        caixa(
          'alerta',
          'O link não abriu?',
          'Ele vale por pouco tempo e só uma vez. Use **Esqueci minha senha** na tela de entrada ou peça um novo convite ao escritório.',
        ),
      ),
  });

  // ------------------------------------------------------------------ login
  pagina({
    id: 'login',
    olho: 'Primeiro acesso',
    titulo: 'Entre no **sistema**',
    sub: 'Nas próximas vezes, é só abrir o endereço do sistema e entrar com o seu e-mail e a sua senha.',
    html:
      figs(
        await figura({
          img: 'login',
          larg: FIG,
          altMax: ALT,
          janela: `${SITE}/login`,
          notas: [
            { n: 1, t: 'Seu e-mail', alvo: 'email', lado: 'e', dist: 7 },
            { n: 2, t: 'Sua senha', alvo: 'senha', lado: 'e', dist: 7 },
            { n: 3, t: 'Clique em Entrar', alvo: 'entrar', lado: 'e', dist: 7 },
            { n: 4, alvo: 'esqueci', lado: 'd', dist: 2.2 },
          ],
        }),
      ) +
      lado(
        `<div class="endereco"><small>Endereço do sistema</small><strong>${LINK}</strong><span>Salve nos favoritos do navegador.</span></div>`,
        passos([
          { t: 'Digite o seu e-mail', x: 'O mesmo que recebeu o convite.' },
          { t: 'Digite a sua senha', x: 'O ícone do olho mostra o que você digitou.' },
          { t: 'Clique em Entrar' },
          { t: 'Esqueceu a senha?', x: 'Clique em **Esqueci minha senha** e informe o seu e-mail: chega um link para criar outra.' },
        ]),
        caixa('nota', 'Saiu sozinho?', 'Por segurança, o sistema encerra a sessão depois de 1 hora sem uso. É só entrar de novo.'),
      ),
  });

  // ----------------------------------------------------------- tela inicial
  pagina({
    id: 'inicio',
    olho: 'Primeiro acesso',
    titulo: 'Conheça a **tela inicial**',
    sub: 'Tudo o que você usa fica no módulo Classificação, no menu da esquerda.',
    html:
      figs(
        await figura({
          img: 'inicio',
          larg: FIG,
          altMax: ALT,
          janela: SITE,
          notas: [
            { n: 1, t: 'Seu menu', alvo: 'menu', lado: 'b', dist: 5 },
            { n: 2, alvo: 'botao', lado: 'e', dist: 2.4 },
            { n: 3, alvo: 'trancados', lado: 'd', dist: 1.6, mira: 0.27 },
            { n: 4, t: 'Sair', alvo: 'sair', lado: 'c', dist: 4 },
          ],
        }),
      ) +
      lado(
        passos([
          {
            t: 'Menu Classificação',
            x: 'As quatro telas que você usa: **Dashboard**, **Classificar extrato**, **Histórico** e **Classificações**.',
          },
          { t: 'Atalho para começar', x: 'O botão **Classificar extrato** leva direto ao envio do extrato.' },
          { t: 'Áreas com cadeado', x: '**Cadastros** e **Importação** são de uso do escritório.' },
          { t: 'Seu login e a saída', x: 'Seu e-mail aparece aqui. O ícone ao lado sai do sistema.' },
        ]),
        caixa('dica', 'Atalho:', 'aperte `Ctrl` + `K` em qualquer tela para buscar e ir direto aonde quiser.'),
      ),
  });

  // ------------------------------------------------- lista de classificações
  pagina({
    id: 'lista',
    olho: 'Só na primeira vez',
    titulo: 'Monte a sua **lista de classificações**',
    sub: 'São os nomes que você vai dar aos lançamentos. Você escolhe os seus a partir da lista do escritório.',
    direita: caminho('Classificação', 'Classificações'),
    html:
      figs(
        await figura({
          img: 'lista-vazia',
          larg: FIG,
          altMax: ALT,
          janela: `${SITE}/classificacao/categorias`,
          notas: [
            { n: 1, alvo: 'menu', lado: 'd', dist: 1.4 },
            { n: 2, t: 'Sua empresa', alvo: 'empresa', lado: 'd', dist: 6 },
            { n: 3, t: 'Adicione as saídas', alvo: 'addSaidas', lado: 'b', dist: 6, dx: 10 },
            { n: 4, t: 'Adicione as entradas', alvo: 'addEntradas', lado: 'b', dist: 6, dx: 8 },
          ],
        }),
        `<div class="explica"><span class="bola">${icone('etiqueta')}</span><div><h4>O que é uma classificação?</h4>` +
          `<p>É o nome que diz o que foi cada lançamento do extrato. Exemplos:</p>` +
          `<div class="chips"><em>Saídas</em><span>ÁGUA E ESGOTO</span><span>ALUGUEL</span><span>ENERGIA ELÉTRICA</span><span>FORNECEDORES</span><span>IMPOSTOS E TAXAS</span></div>` +
          `<div class="chips"><em>Entradas</em><span>RECEBIMENTO DE CLIENTES</span><span>VENDAS NO CARTÃO</span><span>RENDIMENTO DE APLICAÇÃO</span></div></div></div>`,
      ) +
      lado(
        passos([
          { t: 'Abra Classificações', x: 'No menu **Classificação**.' },
          { t: 'Confira a empresa', x: 'Com uma empresa só, ela já vem escolhida. A lista vale para todas as suas empresas.' },
          { t: 'Adicione as saídas', x: 'O que você **paga**: água, energia, aluguel, fornecedores…' },
          { t: 'Adicione as entradas', x: 'O que você **recebe**: clientes, vendas no cartão…' },
        ]),
        caixa('nota', '', 'Cada botão abre a janela da próxima página, com a lista preparada pelo escritório.'),
      ),
  });

  pagina({
    id: 'lista2',
    olho: 'Só na primeira vez',
    titulo: 'Marque as classificações **que você usa**',
    sub: 'Na janela, marque as que aparecem nos seus extratos. Depois dá para incluir ou tirar quando quiser.',
    direita: caminho('Classificação', 'Classificações'),
    html:
      `<div class="par">` +
      `<div><p class="rotulo">A janela da lista do escritório</p>` +
      (await figura({
        img: 'lista-janela',
        larg: 100,
        altMax: ALT - 14,
        recorte: { alvo: 'janela', margem: 0 },
        notas: [
          { n: 1, caixa: [65, 255, 15, 15], lado: 'e', dist: 2.2, raio: 0.9, folga: 0.55 },
          { n: 2, alvo: 'todas', lado: 'd', dist: 1.6 },
          { n: 3, t: 'Clique em Adicionar', alvo: 'adicionar', lado: 'b', dist: 3 },
        ],
      })) +
      `</div>` +
      `<div class="meio">${icone('seta')}</div>` +
      `<div><p class="rotulo">A sua lista, pronta</p>` +
      (await figura({
        img: 'lista-pronta',
        larg: 78,
        altMax: ALT - 14,
        recorte: { alvo: 'saidas', margem: 10 },
        notas: [{ n: 4, t: 'Tira da lista', alvo: 'remover', lado: 'e', dist: 5 }],
      })) +
      `</div></div>` +
      lado(
        passos([
          { t: 'Marque o que você usa', x: 'Clique na caixinha de cada classificação.' },
          { t: 'Atalhos', x: '**Marcar todas** seleciona a lista inteira. No campo de cima, procure pelo nome.' },
          { t: 'Clique em Adicionar', x: 'As marcadas entram na sua lista. Repita para as **entradas**.' },
          { t: 'Mudou de ideia?', x: '**remover** tira a classificação da sua lista.' },
        ]),
        caixa('dica', 'Faltou alguma?', 'Se a classificação não existe na lista do escritório, peça para o escritório incluir.'),
      ),
  });

  // ---------------------------------------------------------- enviar extrato
  pagina({
    id: 'enviar',
    olho: 'Todo mês · etapa 1',
    titulo: 'Envie o **extrato do mês**',
    sub: 'Use o arquivo baixado do site ou do aplicativo do banco.',
    direita: trilha(0),
    html:
      figs(
        await figura({
          img: 'enviar-vazio',
          larg: FIG,
          altMax: ALT,
          janela: `${SITE}/classificacao`,
          notas: [
            { n: 1, alvo: 'menu', lado: 'd', dist: 1.4 },
            { n: 2, t: 'Escolha a empresa', alvo: 'empresa', lado: 'c', dist: 3.4, mira: 0.62 },
            { n: 3, t: 'Arraste ou clique', alvo: 'arquivo', lado: 'd', dist: 6, mira: 0.62 },
            { n: 4, t: 'Ler extrato', alvo: 'ler', lado: 'd', dist: 6 },
          ],
        }),
      ) +
      lado(
        passos(
          [
            { t: 'Abra Classificar extrato', x: 'No menu **Classificação**.' },
            { t: 'Escolha a empresa', x: 'A dona do extrato.' },
            {
              t: 'Coloque o arquivo',
              x: 'Arraste o extrato para o quadro pontilhado, ou clique nele para escolher. Aceita **PDF, OFX, CSV, XLS e XLSX**.',
            },
            { t: 'Clique em Ler extrato', x: 'O sistema lê os lançamentos e abre a tela de classificação.' },
          ],
          { classe: 'compacto' },
        ),
        `<div class="mini">` +
          (await figura({ img: 'enviar-pronto', larg: 66, recorte: { x: 49, y: 570, w: 356, h: 86 } })) +
          `<p class="legenda">${rico('**PDF com senha?** Depois de escolher o arquivo aparece este campo. Digite a mesma senha que abre o PDF.')}</p></div>`,
        caixa('alerta', 'Uma vez só.', 'O sistema não aceita o mesmo extrato duas vezes, nem um que repita um período já enviado.'),
      ),
  });

  // ------------------------------------------------------ tela de classificar
  pagina({
    id: 'tela',
    olho: 'Todo mês · etapa 2',
    titulo: 'A tela de **classificação**',
    sub: 'Depois de ler o extrato, o sistema mostra o resumo e o que já conseguiu preencher sozinho.',
    direita: trilha(1),
    html:
      figs(
        await figura({
          img: 'revisao-topo',
          larg: FIG,
          altMax: ALT,
          recorte: { x: 0, y: 84, w: 1008, h: 644 },
          notas: [
            { n: 1, t: 'Etapas', caixa: [32, 184, 686, 38], lado: 'd', dist: 5 },
            { n: 2, alvo: 'resumo', lado: 'e', dist: 1.4 },
            { n: 3, alvo: 'progresso', lado: 'e', dist: 1.4 },
            { n: 4, alvo: 'memoria', lado: 'e', dist: 1.4 },
          ],
        }),
      ) +
      lado(
        passos([
          { t: 'Etapas', x: 'Mostram onde você está. Agora: **Classificar**.' },
          { t: 'Resumo do extrato', x: 'Quantos lançamentos foram lidos e o total de entradas e saídas. Confira com o seu extrato.' },
          { t: 'Seu progresso', x: 'Quantos já estão classificados e quantos faltam (**pendentes**).' },
          { t: 'Memória', x: 'O que o sistema preencheu sozinho, porque você já classificou assim antes.' },
        ]),
        caixa(
          'dica',
          'No primeiro extrato vem tudo em branco.',
          'A partir do segundo mês, o sistema já traz preenchido o que conhece.',
        ),
      ),
  });

  pagina({
    id: 'classificar',
    olho: 'Todo mês · etapa 2',
    titulo: 'Classifique **cada lançamento**',
    sub: 'Mais abaixo na mesma tela fica a lista dos lançamentos. Escolha a classificação de cada um.',
    direita: trilha(1),
    html:
      figs(
        await figura({
          img: 'tabela-inicio',
          larg: FIG,
          altMax: ALT,
          recorte: { x: 0, y: 58, w: 1008, h: 702 },
          notas: [
            { n: 1, t: 'Filtros', alvo: 'filtros', lado: 'd', dist: 5 },
            { n: 5, t: 'Atalhos do teclado', alvo: 'atalhos', lado: 'd', dist: 5 },
            { n: 2, t: 'Escolha aqui', alvo: 'pendente', lado: 'd', dist: 3.6 },
            { n: 3, alvo: 'seloMemoria', lado: 'd', dist: 1.8 },
            { n: 4, alvo: 'seloSugestao', lado: 'd', dist: 1.8 },
          ],
        }),
      ) +
      lado(
        passos(
          [
            { t: 'Filtre a lista', x: '**Saídas**, **Entradas**, **Pendentes** (o que falta) ou **Todas**.' },
            { t: 'Escolha a classificação', x: 'Borda amarela = falta classificar. Clique no campo e escolha na lista.' },
            { t: 'Selo “memória”', x: 'O sistema preencheu sozinho. Confira; se estiver errado, troque.' },
            { t: 'Selo “sugestão”', x: 'O sistema não tem certeza. Confira com atenção.' },
            {
              t: 'Mais rápido no teclado',
              x: 'Digite as primeiras letras da classificação. `Enter` desce para o próximo; `Shift` + `Enter` volta.',
            },
          ],
          { classe: 'compacto' },
        ),
      ),
  });

  pagina({
    id: 'ajuda',
    olho: 'Todo mês · etapa 2',
    titulo: 'O sistema **trabalha com você**',
    sub: 'Lançamentos repetidos são preenchidos juntos, e as Ações em massa adiantam o que falta.',
    direita: trilha(1),
    html:
      figs(
        await figura({
          img: 'tabela-iguais',
          larg: FIG,
          recorte: { x: 0, y: 150, w: 1008, h: 472 },
          notas: [
            { n: 3, t: 'Desfazer', alvo: 'desfazer', lado: 'c', dist: 4 },
            { n: 1, t: 'Você escolheu', alvo: 'escolhida', lado: 'd', dist: 3.6 },
            { n: 2, t: 'Foi junto', alvo: 'igual', lado: 'd', dist: 3.6 },
          ],
        }),
        await figura({
          img: 'revisao-topo',
          larg: FIG,
          recorte: { alvo: 'massa', margem: [16, 10, 16, 12] },
          notas: [
            { n: 4, t: 'Faltou uma? Adicione aqui', caixa: [53, 791, 515, 36], lado: 'c', dist: 3, mira: 0.68 },
            { n: 5, t: 'Usa a memória', alvo: 'preencher', lado: 'd', dist: 3.6 },
            { n: 6, t: 'Todas de uma vez', caixa: [53, 861, 548, 54], lado: 'd', dist: 3.6 },
          ],
        }),
      ) +
      lado(
        passos(
          [
            { t: 'Você classifica um…', x: 'Escolha a classificação de um lançamento.' },
            { t: '…e os iguais vão junto', x: 'Os outros com a **mesma descrição** neste extrato são preenchidos sozinhos.' },
            { t: 'Não era isso?', x: 'Clique em **desfazer** no aviso.' },
            { t: 'Faltou uma classificação?', x: 'Adicione sem sair da tela, direto da lista do escritório.' },
            { t: 'Preencher pela memória', x: 'Preenche os pendentes que o sistema já conhece.' },
            { t: 'Classificar em massa', x: 'Põe a mesma classificação em **todas** as saídas (ou entradas), até nas já classificadas. Use com cuidado.' },
          ],
          { classe: 'compacto' },
        ),
      ),
  });

  // --------------------------------------------------------- salvar e aprovar
  pagina({
    id: 'aprovar',
    olho: 'Todo mês · etapa 3',
    titulo: '**Salve e aprove** as classificações',
    sub: 'Um botão só faz as duas coisas: grava o que você classificou e registra a sua aprovação.',
    direita: trilha(2),
    html:
      figs(
        await figura({
          img: 'tabela-pronta',
          larg: FIG,
          recorte: { x: 0, y: 470, w: 1008, h: 290 },
          notas: [
            { n: 1, alvo: 'status', lado: 'e', dist: 1.2 },
            { n: 2, t: 'Clique aqui', alvo: 'salvar', lado: 'b', dist: 2.6 },
          ],
        }),
        // a janela fica embaixo do botão que a abre; as observações, à esquerda
        `<div class="aolado inv">` +
          `<div class="txt">` +
          `<p class="rotulo">Bom saber</p>` +
          `<div class="mini"><h4>O que fica registrado</h4><p>O seu login, o dia, a hora e o IP da aprovação.</p></div>` +
          `<div class="mini"><h4>E o que veio da memória?</h4><p>Se você não trocou, fica valendo como está.</p></div>` +
          `<div class="mini"><h4>Botão Descartar</h4><p>Desfaz as alterações que ainda não foram salvas.</p></div>` +
          `</div>` +
          (await figura({
            img: 'aprovar-janela',
            larg: 106,
            recorte: { alvo: 'janela', margem: 0 },
            notas: [
              { n: 3, alvo: 'declaracao', lado: 'e', dist: 1.4 },
              { n: 4, t: 'Confirme aqui', alvo: 'confirmar', lado: 'b', dist: 2.8 },
            ],
          })) +
          `</div>`,
      ) +
      lado(
        passos([
          { t: 'Confira o rodapé', x: 'Ele avisa quantas alterações ainda não foram salvas.' },
          { t: 'Clique em Salvar e aprovar', x: 'Não existe um botão só de salvar.' },
          { t: 'Leia a declaração', x: 'Você confirma que conferiu as classificações.' },
          { t: 'Conferi, salvar e aprovar', x: 'Clique para concluir.' },
        ]),
        caixa(
          'dica',
          'Não terminou tudo?',
          'Pode aprovar em partes: o que já está classificado é aprovado e o restante fica para depois.',
        ),
      ),
  });

  pagina({
    id: 'aprovado',
    olho: 'Todo mês · etapa 3',
    titulo: 'Pronto: **extrato aprovado**',
    sub: 'A sua parte termina aqui. O escritório já enxerga a aprovação e segue com a contabilidade.',
    direita: trilha(3),
    html:
      figs(
        await figura({
          img: 'aprovado-topo',
          larg: FIG,
          altMax: ALT,
          recorte: { x: 0, y: 84, w: 1008, h: 676 },
          notas: [
            { n: 1, alvo: 'aprovado', lado: 'e', dist: 1.4 },
            { n: 2, alvo: 'aprovacoes', lado: 'e', dist: 1.4 },
            { n: 3, t: 'Tudo aprovado', caixa: [834, 695, 125, 40], lado: 'e', dist: 5 },
          ],
        }),
      ) +
      lado(
        passos(
          [
            { t: 'Aviso verde', x: 'Confirma o dia e a hora da sua aprovação.' },
            { t: 'Suas aprovações', x: 'Clique no título para abrir o registro de cada vez que você aprovou.' },
            { t: 'Botão “Aprovado”', x: 'Fica parado enquanto não houver nada novo para aprovar.' },
          ],
          { classe: 'compacto' },
        ),
        `<div class="mini">` +
          (await figura({ img: 'aprovado-tabela', larg: 66, recorte: { x: 600, y: 262, w: 372, h: 136 } })) +
          `<p class="legenda">${rico('Cada lançamento ganha o selo **✓ aprovado**.')}</p></div>`,
        caixa('nota', 'E depois?', 'Quando o escritório puxa o extrato, ele passa a **enviado à contabilidade** e fica só para consulta.'),
        caixa('alerta', 'Trocou algo depois de aprovar?', 'O extrato volta a aguardar: clique em **Salvar e aprovar** de novo.'),
      ),
  });

  // ---------------------------------------------------------------- histórico
  pagina({
    id: 'historico',
    olho: 'Acompanhe',
    titulo: '**Histórico**: todos os seus extratos',
    sub: 'Veja o que já foi enviado, o que falta aprovar e volte a qualquer extrato.',
    direita: caminho('Classificação', 'Histórico'),
    html:
      figs(
        await figura({
          img: 'historico',
          larg: FIG,
          altMax: ALT,
          janela: `${SITE}/classificacao/historico`,
          notas: [
            // na largura desta captura a etiqueta encosta na tabela: fica colada no menu
            { n: 1, alvo: 'menu', lado: 'd', dist: 0, folga: 0.6 },
            { n: 6, t: 'Enviar outro extrato', alvo: 'novo', lado: 'e', dist: 5 },
            { n: 2, t: 'Situação', caixa: [826, 316, 158, 350], lado: 'c', dist: 2.8 },
            { n: 3, t: 'Sua aprovação', caixa: [1011, 316, 170, 350], lado: 'c', dist: 2.8 },
            { n: 4, t: 'Abrir', alvo: 'classificar', lado: 'c', dist: 3 },
            { n: 5, alvo: 'excluir', lado: 'd', dist: 1.2 },
          ],
        }),
      ) +
      lado(
        passos(
          [
            { t: 'Abra o Histórico', x: 'No menu **Classificação**.' },
            { t: 'Situação do extrato', x: '**classificando**: ainda dá para alterar. **enviado à contabilidade**: só consulta.' },
            { t: 'Sua aprovação', x: '**falta aprovar**, **parcial** (aprovou uma parte) ou **✓ aprovado**, com a data.' },
            { t: 'Abrir o extrato', x: '**classificar** continua o trabalho; **abrir** mostra o que já foi enviado.' },
            { t: 'Excluir', x: 'A lixeira apaga o extrato — só enquanto ele está **classificando**.' },
            { t: 'Novo extrato', x: 'Atalho para enviar outro.' },
          ],
          { classe: 'compacto' },
        ),
      ),
  });

  // ---------------------------------------------------------------- dashboard
  pagina({
    id: 'dashboard',
    olho: 'Acompanhe',
    titulo: '**Dashboard**: para onde vai o dinheiro',
    sub: 'Receitas e despesas por classificação, com o valor e o percentual de cada uma.',
    direita: caminho('Classificação', 'Dashboard'),
    html:
      figs(
        await figura({
          img: 'dash-topo',
          larg: FIG,
          altMax: ALT,
          janela: `${SITE}/classificacao/dashboard`,
          notas: [
            { n: 1, alvo: 'menu', lado: 'd', dist: 0, folga: 0.6 },
            { n: 2, t: 'Empresa e período', caixa: [325, 267, 396, 108], lado: 'd', dist: 5 },
            { n: 3, t: 'Totais do período', caixa: [304, 420, 826, 101], lado: 'c', dist: 2.4, mira: 0.7 },
            { n: 4, t: 'Falta classificar', alvo: 'semClassificacao', lado: 'c', dist: 2.4 },
            { n: 5, t: 'Valor e % de cada uma', caixa: [325, 634, 160, 160], lado: 'd', dist: 4, mira: 0.8 },
          ],
        }),
      ) +
      lado(
        passos(
          [
            { t: 'Abra o Dashboard', x: 'No menu **Classificação**.' },
            { t: 'Escolha a empresa e o período', x: 'Em **De** e **Até**. Para ver um mês só, coloque o mesmo mês nos dois.' },
            { t: 'Totais', x: 'Receitas, despesas e o resultado do período.' },
            { t: 'Sem classificação', x: 'O que ainda falta classificar. O link leva ao Histórico.' },
            { t: 'Gráficos', x: 'Quanto cada classificação representa, em valor e em %.' },
          ],
          { classe: 'compacto' },
        ),
        `<div class="mini">` +
          (await figura({ img: 'dash-tabelas', larg: 50, recorte: { alvo: 'copiar', margem: [10, 9, 10, 9] } })) +
          `<p class="legenda">${rico('**Mais abaixo na tela:** a tabela de cada classificação — que você copia para o Excel — e o gráfico de receitas x despesas por mês.')}</p></div>`,
        caixa('nota', '', 'Só entram os lançamentos **já classificados**.'),
      ),
  });

  // ------------------------------------------------------------------- avisos
  const aviso = async (n, img, titulo, oque, fazer) =>
    `<div class="aviso"><h4><b>${n}</b>${titulo}</h4>` +
    (await figura({ img, larg: 98 })) +
    `<dl><div><dt>O que é</dt><dd>${rico(oque)}</dd></div><div><dt>O que fazer</dt><dd>${rico(fazer)}</dd></div></dl>` +
    `</div>`;
  pagina({
    id: 'avisos',
    olho: 'Se aparecer um aviso',
    titulo: 'Avisos que **podem aparecer**',
    sub: 'Eles protegem os seus dados: evitam extrato na empresa errada, extrato repetido e imposto esquecido.',
    corpoClasse: 'um',
    html:
      `<div class="grade-avisos">` +
      (await aviso(
        1,
        'aviso-confirmar',
        'Confirmar a empresa',
        'O sistema não achou no arquivo o CNPJ nem o número da conta.',
        'Marque **Confirmo que este extrato é da…** e clique em **Enviar de novo**.',
      )) +
      (await aviso(
        2,
        'aviso-outra-empresa',
        'Extrato de outra empresa',
        'O CNPJ ou CPF do extrato não é o da empresa escolhida.',
        'Escolha a empresa certa e envie de novo. Se a conta é mesmo dessa empresa (ex.: está no CPF do sócio), fale com o escritório.',
      )) +
      (await aviso(
        3,
        'aviso-repetido',
        'Extrato repetido',
        'Esse extrato já está no sistema, com os mesmos lançamentos.',
        'Clique em **Abrir o extrato que já foi importado** e continue nele. Para trocar o arquivo, exclua o antigo no Histórico e envie de novo.',
      )) +
      (await aviso(
        4,
        'aviso-retiradas',
        'Retiradas acima de R$ 50 mil',
        'Pró-labore + distribuição de lucros passaram de R$ 50.000,00 no mês.',
        '**Avise o escritório** para gerar a guia do imposto. Você pode continuar classificando e aprovar normalmente.',
      )) +
      `</div>`,
  });

  // ------------------------------------------------------------------ dúvidas
  const q = (ico, pergunta, resposta) => `<div class="q"><h4>${icone(ico)}<span>${rico(pergunta)}</span></h4><p>${rico(resposta)}</p></div>`;
  pagina({
    id: 'duvidas',
    olho: 'Dúvidas rápidas',
    titulo: 'Ficou com **alguma dúvida**?',
    sub: 'As perguntas mais comuns de quem está começando.',
    corpoClasse: 'duvidas',
    html:
      `<div class="faq">` +
      q('chave', 'Esqueci minha senha.', 'Na tela de entrada, clique em **Esqueci minha senha** e informe o seu e-mail. Chega um link para criar outra.') +
      q('relogio', 'O sistema saiu sozinho.', 'É por segurança: depois de 1 hora sem uso, a sessão é encerrada. Entre de novo.') +
      q(
        'arquivo',
        'Quais arquivos posso enviar?',
        '**PDF, OFX, CSV, XLS ou XLSX**, de até 25 MB. Use o arquivo baixado do banco — foto ou PDF escaneado o sistema não lê.',
      ) +
      q(
        'etiqueta',
        'Faltou uma classificação.',
        'Adicione em **Classificações** ou no botão **Adicionar classificações** da tela. Se não existir na lista, peça ao escritório.',
      ) +
      q('check', 'Classifiquei errado. E agora?', 'Enquanto o extrato estiver **classificando**, é só trocar e clicar em **Salvar e aprovar** de novo.') +
      q('lixeira', 'Enviei o extrato errado.', 'No **Histórico**, clique na lixeira — vale enquanto ele está **classificando**. Depois disso, fale com o escritório.') +
      q(
        'historico',
        'Posso fazer aos poucos?',
        'Sim. Classifique uma parte, clique em **Salvar e aprovar** e continue outro dia. O que falta fica como pendente.',
      ) +
      q('empresa', 'Tenho mais de uma empresa.', 'O mesmo login acessa todas. Escolha a empresa ao enviar o extrato; a lista de classificações é a mesma.') +
      q('alerta', 'Saí da tela sem salvar.', 'O que não foi salvo com **Salvar e aprovar** se perde. Antes de sair, olhe o aviso no rodapé da tela.') +
      `<div class="ajuda-final">${icone('pessoas')}<div><strong>Precisa de ajuda?</strong><span>Fale com o seu escritório de contabilidade — ele acompanha os seus extratos pelo mesmo sistema.</span></div></div>` +
      `</div>` +
      `<div class="celular">` +
      (await figura({
        img: 'cel-menu',
        larg: 52,
        altMax: 104,
        notas: [{ n: '', alvo: 'menu', lado: 'd', dist: 3, seta: false }],
      })) +
      `<p>${rico('**Funciona no celular.** Toque em ☰, no canto de cima, e o menu abre assim.')}</p></div>`,
  });

  // números de página nos textos
  const pg = Object.fromEntries(lista.map((p, i) => [p.id, i + 1]));
  for (const p of lista) p.html = p.html.replace(/\{\{pg:(\w+)\}\}/g, (_, id) => pg[id] ?? '?');
  return lista;
}
