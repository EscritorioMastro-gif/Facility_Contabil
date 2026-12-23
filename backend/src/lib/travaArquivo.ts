/**
 * Trava do arquivo enviado (pedido de 2026-12-23: "coloca a trava no site do
 * Facility também"). O extrato vem de fora — o cliente manda pelo login dele —
 * e o original vai sozinho para a pasta do Drive do escritório (painel/pasta.ts).
 * Aqui ele é recusado antes de ser lido ou guardado quando é:
 *   - planilha com macro (também a antiga, Excel 4.0), objeto embutido ou senha;
 *   - PDF com script, arquivo anexado ou comando para abrir programa;
 *   - arquivo cujo conteúdo não é o que o nome diz.
 * O .xls que por dentro é .xlsx, como os bancos mandam, passa.
 *
 * A mesma regra existe no PC (facility_pasta.py, motivo_recusa), que confere de
 * novo antes de gravar na pasta: mudou aqui, mude lá. Não é antivírus.
 */
import type { NextFunction, Request, Response } from 'express';
import { constants, inflateRawSync, inflateSync } from 'node:zlib';
import { badRequest } from './httpError.js';
import { logger } from './logger.js';

/** O que se descompacta de um arquivo para checar (bomba de zip). */
const LIMITE_ABERTO = 60 * 1024 * 1024;
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const NAO_PLANILHA = 'o conteúdo não é uma planilha';
const utf16 = (s: string) => Buffer.from(s, 'utf16le');
const comeca = (b: Buffer, s: string) => b.subarray(0, s.length).toString('latin1') === s;

/** Planilha .xls de verdade (OLE2): os nomes das partes ficam em UTF-16 no diretório do arquivo. */
function recusaXlsAntigo(b: Buffer): string | null {
  if (b.includes(utf16('EncryptedPackage')) || b.includes(utf16('EncryptionInfo'))) return 'planilha com senha';
  if (b.includes(utf16('_VBA_PROJECT'))) return 'planilha com macro';
  // macro antiga (Excel 4.0): registro BOUNDSHEET (0x0085) de uma folha do tipo 1; o tamanho tem que bater com o nome
  for (let i = b.indexOf(0x85); i >= 0 && i + 12 <= b.length; i = b.indexOf(0x85, i + 1)) {
    if (b[i + 1] !== 0 || b[i + 3] !== 0 || b[i + 8]! > 2 || b[i + 9] !== 1 || b[i + 11]! > 1) continue;
    const letras = b[i + 10]!;
    if (letras && b[i + 2] === 8 + letras * (b[i + 11] === 1 ? 2 : 1)) return 'planilha com macro antiga (Excel 4.0)';
  }
  if (b.includes(utf16('\u0001Ole10Native'))) return 'planilha com objeto embutido';
  if (!b.includes(utf16('Workbook')) && !b.includes(utf16('Book'))) return NAO_PLANILHA;
  return null;
}

type Parte = { nome: string; metodo: number; comprimido: number; tamanho: number; local: number };

/** Tudo que há no zip, inclusive nomes repetidos. null = estragado. */
function partesDoZip(b: Buffer): Parte[] | null {
  let fim = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) {
      fim = i;
      break;
    }
  }
  if (fim < 0) return null;
  const total = b.readUInt16LE(fim + 10);
  const inicio = fim - b.readUInt32LE(fim + 12);
  const antes = inicio - b.readUInt32LE(fim + 16); // o que vier antes do zip desloca tudo
  if (inicio < 0 || antes < 0) return null;
  const partes: Parte[] = [];
  let p = inicio;
  while (p < fim) {
    if (p + 46 > fim || b.readUInt32LE(p) !== 0x02014b50) return null;
    const nomeLen = b.readUInt16LE(p + 28);
    partes.push({
      nome: b.toString('utf8', p + 46, p + 46 + nomeLen).replace(/\\/g, '/').toLowerCase(),
      metodo: b.readUInt16LE(p + 10),
      comprimido: b.readUInt32LE(p + 20),
      tamanho: b.readUInt32LE(p + 24),
      local: antes + b.readUInt32LE(p + 42),
    });
    p += 46 + nomeLen + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return partes.length === total ? partes : null;
}

function lerParte(b: Buffer, e: Parte): string | null {
  if (e.local + 30 > b.length || b.readUInt32LE(e.local) !== 0x04034b50) return null;
  const inicio = e.local + 30 + b.readUInt16LE(e.local + 26) + b.readUInt16LE(e.local + 28);
  if (inicio + e.comprimido > b.length) return null;
  const dados = b.subarray(inicio, inicio + e.comprimido);
  if (e.metodo === 0) return dados.toString('latin1');
  if (e.metodo !== 8) return null;
  try {
    return inflateRawSync(dados, { maxOutputLength: e.tamanho + 1 }).toString('latin1');
  } catch {
    return null;
  }
}

/** .xlsx/.xlsm (e o .xls que por dentro é .xlsx). */
function recusaPlanilhaZip(b: Buffer): string | null {
  const estragada = 'planilha estragada ou com senha';
  const partes = partesDoZip(b);
  if (!partes) return estragada;
  const indices = partes.filter((e) => e.nome.endsWith('.rels') || e.nome === '[content_types].xml');
  if (indices.reduce((s, e) => s + e.tamanho, 0) > LIMITE_ABERTO) return 'planilha grande demais para checar';
  // o índice também diz o que cada parte é: trocar o nome do vbaProject.bin não esconde a macro
  const textos: string[] = [];
  for (const e of indices) {
    const t = lerParte(b, e);
    if (t === null) return estragada;
    textos.push(t.toLowerCase());
  }
  const nome = (rx: RegExp) => partes.some((e) => rx.test(e.nome));
  const indice = (s: string) => textos.some((t) => t.includes(s));
  if (nome(/vbaproject/) || indice('vbaproject')) return 'planilha com macro';
  if (nome(/\/macrosheets\//) || indice('macrosheet')) return 'planilha com macro antiga (Excel 4.0)';
  if (nome(/\/embeddings\/|\/activex\//) || indice('oleobject') || indice('activex')) return 'planilha com objeto embutido';
  if (!nome(/^\[content_types\]\.xml$/) || !nome(/^xl\/workbook\w*\.(xml|bin)$/)) return NAO_PLANILHA;
  return null;
}

const PDF_PERIGO: Record<string, string> = {
  JavaScript: 'script',
  JS: 'script',
  Launch: 'comando para abrir programa',
  EmbeddedFile: 'arquivo anexado',
  EmbeddedFiles: 'arquivo anexado',
  RichMedia: 'mídia embutida',
};
/** "/Java#53cript" é o mesmo que "/JavaScript". */
const semEscape = (s: string) => s.replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

/**
 * Olha os objetos do PDF, também os guardados em blocos compactados (ObjStm).
 * O desenho das páginas fica de fora: é dado, não comando. PDF com senha: só dá
 * para ver a parte de fora dos blocos (extrato com senha é comum).
 */
function recusaPdf(b: Buffer): string | null {
  const s = b.toString('latin1');
  let motivo: string | null = null;
  const perigoso = (trecho: string) => {
    const m = /\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia)(?![A-Za-z0-9_.#-])/.exec(semEscape(trecho));
    if (m) motivo = `PDF com ${PDF_PERIGO[m[1]!]}`;
    return !!m;
  };
  let pos = 0;
  let aberto = 0;
  const rx = /stream\r?\n/g;
  for (let m = rx.exec(s); m; m = rx.exec(s)) {
    if (s.slice(Math.max(0, m.index - 3), m.index) === 'end') continue;
    const trecho = s.slice(pos, m.index);
    if (perigoso(trecho)) return motivo;
    const dados = m.index + m[0].length;
    const fim = s.indexOf('endstream', dados);
    if (fim < 0) {
      pos = m.index;
      break;
    }
    let dic = trecho.slice(-2000);
    dic = dic.slice(dic.lastIndexOf(' obj') + 1);
    if (/\/ObjStm(?![A-Za-z])/.test(semEscape(dic))) {
      try {
        const lido = inflateSync(b.subarray(dados, fim), {
          maxOutputLength: LIMITE_ABERTO - aberto,
          finishFlush: constants.Z_SYNC_FLUSH, // bloco cortado: olha o que der
        });
        aberto += lido.length;
        if (perigoso(lido.toString('latin1'))) return motivo;
      } catch (e) {
        if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') return 'PDF grande demais para checar';
        // com senha, ou outro tipo de compactação: não dá para olhar
      }
      if (aberto >= LIMITE_ABERTO) return 'PDF grande demais para checar';
    }
    pos = fim;
    rx.lastIndex = fim;
  }
  return perigoso(s.slice(pos)) ? motivo : null;
}

/** Por que este arquivo não pode ser aceito, ou null (pode). Extensão que o sistema não usa: quem recusa é a rota. */
export function motivoRecusa(nome: string, b: Buffer): string | null {
  const ext = nome.split('.').pop()?.toLowerCase() ?? '';
  const ole = b.subarray(0, OLE.length).equals(OLE);
  if (ext === 'pdf') {
    // o PDF pode ter um pouco de lixo antes do começo, mas nunca ser outro tipo de arquivo
    if (!b.subarray(0, 1024).includes('%PDF-') || comeca(b, 'MZ') || comeca(b, 'PK') || ole) return 'o conteúdo não é um PDF';
    return recusaPdf(b);
  }
  if (ext === 'xls' || ext === 'xlsx' || ext === 'xlsm') {
    if (ole) return recusaXlsAntigo(b);
    return comeca(b, 'PK') ? recusaPlanilhaZip(b) : NAO_PLANILHA;
  }
  if (ext === 'ofx' || ext === 'qfx' || ext === 'csv' || ext === 'txt') {
    // texto puro; em UTF-16 o zero só aparece como metade de uma letra
    const le = b[0] === 0xff && b[1] === 0xfe;
    const be = b[0] === 0xfe && b[1] === 0xff;
    let ruim: boolean;
    if (le || be) {
      ruim = b.length % 2 === 1;
      for (let i = 2; i + 1 < b.length && !ruim; i += 2) ruim = b[i] === 0 && b[i + 1] === 0;
    } else {
      ruim = b.includes(0) || comeca(b, 'MZ') || comeca(b, 'PK\x03\x04') || comeca(b, 'Rar!') || comeca(b, '%PDF');
    }
    return ruim ? `o conteúdo não é um ${ext === 'csv' ? 'CSV' : ext === 'txt' ? 'arquivo de texto' : 'OFX'}` : null;
  }
  return null;
}

/** O que a pessoa faz para conseguir enviar. */
function comoResolver(motivo: string): string {
  if (/macro|objeto|senha|estragada/.test(motivo))
    return 'Abra no Excel, tire a senha se tiver, salve como "Pasta de Trabalho do Excel (.xlsx)" e envie de novo — ou mande em OFX ou CSV.';
  if (motivo.startsWith('PDF')) return 'Baixe o extrato de novo no site do banco, ou mande em OFX.';
  if (/conteúdo/.test(motivo)) return 'Confira se é o arquivo certo e baixe de novo no site do banco.';
  return 'Mande o extrato em OFX ou CSV.';
}

/** Depois do multer (`upload.single('file')`): arquivo perigoso não chega na leitura nem no Storage. */
export function travaDoArquivo(req: Request, _res: Response, next: NextFunction): void {
  try {
    const motivo = req.file ? motivoRecusa(req.file.originalname, req.file.buffer) : null;
    if (!motivo) return next();
    logger.warn({ motivo, login: req.auth?.userId, bytes: req.file!.size }, 'arquivo recusado pela trava');
    next(badRequest(`Arquivo recusado por segurança: ${motivo}. ${comoResolver(motivo)}`, { code: 'arquivo_recusado' }));
  } catch (err) {
    next(err);
  }
}
