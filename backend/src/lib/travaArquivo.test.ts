/** Trava do arquivo enviado: o que passa, o que é recusado e as rotas de envio. Arquivos inofensivos, montados aqui. */
import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../statements/parserClient.js', () => ({ callParser: vi.fn(), callParserExcel: vi.fn(), lerPlanilha: vi.fn() }));
import { callParser, callParserExcel, lerPlanilha } from '../statements/parserClient.js';
import { statementsRouter } from '../statements/router.js';
import { portalExtratosRouter } from '../portal/extratos.js';
import { errorHandler } from '../middleware/error.js';
import { PDF_MINIMO, PLANILHA, zipDeTeste } from '../test/xlsx.js';
import { motivoRecusa } from './travaArquivo.js';

const CT = '[Content_Types].xml';
const zip = (extra: Record<string, string> = {}, base: Record<string, string> = { [CT]: '<Types/>', 'xl/workbook.xml': '<w/>' }) =>
  zipDeTeste(Object.entries({ ...base, ...extra }), true);
const OLE = Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(504)]);
const u16 = (s: string) => Buffer.from(s, 'utf16le');
const xls = (...partes: Buffer[]) => Buffer.concat([OLE, u16('Workbook'), ...partes]);
const folha = (tipo: number) => Buffer.from([0x85, 0, 0x0c, 0, 1, 2, 3, 4, 0, tipo, 4, 0, 0x50, 0x6c, 0x61, 0x6e]);
const pdf = (dic: string) => Buffer.from(`%PDF-1.4\n1 0 obj\n<<${dic}>>\nendobj\n%%EOF`, 'latin1');
const objStm = (dentro: string | Buffer, nome = '/ObjStm') => {
  const d = deflateSync(Buffer.from(dentro as string));
  return Buffer.concat([
    Buffer.from(`%PDF-1.5\n1 0 obj\n<</Type ${nome}/Filter/FlateDecode/Length ${d.length}>>\nstream\r\n`, 'latin1'),
    d,
    Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
  ]);
};

describe('motivoRecusa', () => {
  it.each<[string, string, Buffer]>([
    ['planilha', 'a.xlsx', PLANILHA],
    ['.xls que por dentro é .xlsx (bancos)', 'a.xls', PLANILHA],
    ['.xlsm sem macro', 'a.xlsm', PLANILHA],
    ['.xls antigo', 'a.xls', xls(folha(0))],
    ['PDF com OpenAction de zoom', 'a.pdf', pdf('/Type/Catalog/OpenAction 3 0 R')],
    ['PDF com objetos compactados', 'a.PDF', objStm('<</Type/Page>>')],
    ['PDF com lixo antes', 'a.pdf', Buffer.concat([Buffer.from('\r\n'), PDF_MINIMO])],
    ['OFX', 'a.ofx', Buffer.from('OFXHEADER:100')],
    ['OFX salvo como .txt', 'a.txt', Buffer.from('OFXHEADER:100')],
    ['CSV em UTF-16', 'a.csv', Buffer.from('\ufeffdata;descrição', 'utf16le')],
    ['extensão que a rota recusa', 'foto.jpg', Buffer.from('x')],
  ])('passa: %s', (_, nome, b) => expect(motivoRecusa(nome, b)).toBeNull());

  it.each<[string, string, Buffer, RegExp]>([
    ['macro', 'a.xlsm', zip({ 'xl/vbaProject.bin': 'x' }), /macro$/],
    ['macro em .xls disfarçado', 'a.xls', zip({ 'xl/vbaProject.bin': 'x' }), /macro$/],
    ['macro com a parte renomeada', 'a.xlsx', zip({ 'xl/foto.bin': 'x', [CT]: 'application/vnd.ms-office.vbaProject' }), /macro$/],
    ['macro no vínculo', 'a.xlsx', zip({ 'xl/_rels/workbook.xml.rels': 'relationships/vbaProject' }), /macro$/],
    ['macro 4.0', 'a.xlsx', zip({ 'xl/macrosheets/s1.xml': 'x' }), /macro antiga/],
    ['objeto embutido', 'a.xlsx', zip({ 'xl/embeddings/oleObject1.bin': 'x' }), /objeto/],
    ['macro no .xls antigo', 'a.xls', xls(u16('_VBA_PROJECT_CUR')), /macro$/],
    ['macro 4.0 no .xls antigo', 'a.xls', xls(folha(1)), /macro antiga/],
    ['planilha com senha', 'a.xlsx', xls(u16('EncryptedPackage')), /senha/],
    ['Word com nome de .xls', 'a.xls', Buffer.concat([OLE, u16('WordDocument')]), /não é uma planilha/],
    ['Word com nome de .xlsx', 'a.xlsx', zip({}, { [CT]: '', 'word/document.xml': '' }), /não é uma planilha/],
    ['zip estragado', 'a.xlsx', Buffer.from('PK\x03\x04lixo'), /estragada/],
    ['programa com nome de .xls', 'a.xls', Buffer.from('MZ'), /não é uma planilha/],
    ['programa com nome de .pdf', 'a.pdf', Buffer.from('MZ%PDF-1.4'), /não é um PDF/],
    ['página com nome de .pdf', 'a.pdf', Buffer.from('<html>'), /não é um PDF/],
    ['script', 'a.pdf', pdf('/S/JavaScript/JS(app.alert(1))'), /script/],
    ['script com letra escondida', 'a.pdf', pdf('/S/Java#53cript'), /script/],
    ['script em bloco compactado', 'a.pdf', objStm('<</S/JavaScript>>'), /script/],
    ['script em bloco com nome escondido', 'a.pdf', objStm('<</S/JavaScript>>', '/Obj#53tm'), /script/],
    ['abrir programa', 'a.pdf', pdf('/S/Launch/F(cmd)'), /comando/],
    ['anexo', 'a.pdf', pdf('/Names<</EmbeddedFiles 3 0 R>>'), /anexado/],
    ['bomba de descompactação', 'a.pdf', objStm(Buffer.alloc(70 * 1024 * 1024)), /grande demais/],
    ['programa com nome de .csv', 'a.csv', Buffer.from('MZ\0\0'), /CSV/],
    ['planilha com nome de .ofx', 'a.ofx', PLANILHA, /OFX/],
  ])('recusa: %s', (_, nome, b, rx) => expect(motivoRecusa(nome, b)).toMatch(rx));
});

describe('rotas de envio: arquivo recusado não é lido nem guardado', () => {
  const tocou = vi.fn();
  const cliente = new Proxy({}, { get: (_t, p) => (p === 'then' ? undefined : tocou(p)) });
  const app = express();
  app.use((req, _res, next) => {
    Object.assign(req, { supabase: cliente, supabaseAdmin: cliente, escritorioId: 'e', auth: { userId: 'u', email: null, papel: 'cliente' } });
    next();
  });
  app.use('/statements', statementsRouter);
  app.use('/portal', portalExtratosRouter);
  app.use(errorHandler);

  it.each([
    '/statements',
    '/statements/excel',
    '/statements/excel/planilha',
    '/statements/classificar',
    '/statements/11111111-1111-1111-1111-111111111111/reimport',
    '/portal/classificar',
  ])('%s', async (rota) => {
    const res = await request(app).post(rota).attach('file', zip({ 'xl/vbaProject.bin': 'x' }), 'extrato.xlsx');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/recusado por segurança: planilha com macro\. Abra no Excel/);
    expect(res.body.details.code).toBe('arquivo_recusado');
    expect(tocou).not.toHaveBeenCalled();
    for (const f of [callParser, callParserExcel, lerPlanilha]) expect(f).not.toHaveBeenCalled();
  });
});
