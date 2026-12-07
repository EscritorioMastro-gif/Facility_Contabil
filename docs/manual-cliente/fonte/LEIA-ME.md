# Manual do cliente — módulo Classificação

O arquivo que vai para os clientes é o `Manual do Cliente - Classificação.pdf`, na pasta
acima. Aqui fica o que gera esse PDF, para refazer quando as telas mudarem.

As telas do manual são do próprio sistema, abertas com um login de cliente de exemplo e
dados fictícios (EMPRESA EXEMPLO LTDA) — nenhum dado real de cliente aparece.

## O que é cada arquivo

| Arquivo | Para que serve |
| --- | --- |
| `conteudo.mjs` | Os textos de cada página e para onde cada seta aponta |
| `manual.css` | O visual das páginas (A4 deitada) |
| `montar.mjs` | Junta tudo em HTML e imprime o PDF |
| `img/` | As capturas de tela (`.jpg`) e a posição dos elementos de cada uma (`.json`) |
| `capturar.mjs` | Abre o sistema e tira as capturas |
| `mock.mjs` | Os dados fictícios e a API de mentira usada nas capturas |
| `imagens.py` | Converte as capturas para JPEG leve (`shots/` → `img/`) |
| `paginas.py` | Transforma o PDF em PNG, para conferir página por página |

Precisa de Node, Python (com `Pillow` e `pypdfium2`), Google Chrome instalado e internet
(as fontes vêm do Google Fonts).

**Rode sempre numa cópia fora do Google Drive** — o `npm install` cria milhares de
arquivos e o Drive tentaria sincronizar todos.

## Mudar só um texto ou uma seta

1. Copie esta pasta para uma pasta local e rode `npm install`.
2. Edite o `conteudo.mjs`.
3. `node montar.mjs` — o PDF sai em `out/manual.pdf`. O comando avisa se algum texto
   estourou a página.
4. `python paginas.py out/manual.pdf out/pg` para conferir as páginas em imagem.

Nas setas, cada nota tem `alvo` (um elemento do `.json` da captura) ou `caixa`
(`[x, y, largura, altura]` em pixels da captura), o `lado` de onde a seta vem
(`d` direita, `e` esquerda, `c` cima, `b` baixo) e a distância em milímetros.

## A tela mudou: refazer as capturas

1. Numa pasta local, copie o `frontend/` do projeto e crie nele um `.env` com:

   ```
   VITE_SUPABASE_URL=https://exemplo.supabase.co
   VITE_SUPABASE_ANON_KEY=chave-publica-de-exemplo
   ```

   (o endereço tem que ser esse: o login de exemplo é guardado com o nome `exemplo`)
2. No `frontend/`: `npm install` e `npx vite build`.
3. Nesta pasta, em PowerShell:

   ```powershell
   $env:FACILITY_DIST = "C:\caminho\frontend\dist"
   node capturar.mjs
   python imagens.py
   node montar.mjs
   ```

`node capturar.mjs classificar historico` refaz só esses cenários (os nomes estão no
fim do `capturar.mjs`). Se um botão mudar de lugar, as setas acompanham sozinhas; se
mudar de nome, acerte o seletor no `capturar.mjs`.
