import { describe, expect, it } from 'vitest';
import {
  etapaDoExtrato,
  extensaoDoOriginal,
  mesesEntre,
  nomeDoExtratoNaPasta,
  nomeNaPasta,
  situacaoDoMes,
  type ExtratoPainel,
  type ExtratoPendente,
  type PendentePasta,
} from './situacao.js';

const extrato = (p: Partial<ExtratoPainel> = {}): ExtratoPainel => ({
  statement_id: 's1',
  client_id: 'c1',
  competencia: '2026-11',
  status: 'gerado',
  origem_modulo: 'classificacao',
  banco_conta_contabil: '10002',
  arquivo_nome: 'itau.ofx',
  period_start: '2026-11-01',
  period_end: '2026-11-30',
  ativos: 40,
  sem_classificacao: 0,
  sem_conta: 0,
  classificacao_alterada_em: null,
  sistema_alterou_em: null,
  gerado_em: '2026-12-05T10:00:00+00:00',
  arquivo: '(105) Dominio 11-2026.txt',
  na_pasta_em: '2026-12-05T10:05:00+00:00',
  na_pasta_pc: 'PC-ESCRITORIO',
  na_pasta_nome: '(105) Dominio 11-2026 GG.txt',
  ...p,
});

describe('etapaDoExtrato', () => {
  it('lendo, classificando, classificado 100%, na Importação', () => {
    expect(etapaDoExtrato(extrato({ status: 'parsing' })).situacao).toBe('classificando');
    expect(etapaDoExtrato(extrato({ status: 'classificacao', sem_classificacao: 3 }))).toEqual({
      situacao: 'classificando',
      texto: 'Faltam 3 lançamentos a classificar',
      faltam: 3,
    });
    expect(etapaDoExtrato(extrato({ status: 'classificacao', sem_classificacao: 1 })).texto).toBe(
      'Faltam 1 lançamento a classificar',
    );
    expect(etapaDoExtrato(extrato({ status: 'classificacao' })).situacao).toBe('falta_gerar');
    expect(etapaDoExtrato(extrato({ status: 'revisao', sem_conta: 2 })).texto).toBe('Na Importação — 2 lançamentos sem conta');
    expect(etapaDoExtrato(extrato({ status: 'revisao' })).texto).toBe('Na Importação — pronto para gerar');
  });

  it('gerado: na pasta, falta ir para a pasta, mudou depois de gerado', () => {
    expect(etapaDoExtrato(extrato()).situacao).toBe('na_pasta');
    expect(etapaDoExtrato(extrato({ na_pasta_em: null })).situacao).toBe('gerado');
    expect(etapaDoExtrato(extrato({ sistema_alterou_em: '2026-12-06T00:00:00+00:00' })).situacao).toBe('refazer');
    // cliente trocou classificação aprovada DEPOIS de gerar → refazer; antes → não
    expect(etapaDoExtrato(extrato({ classificacao_alterada_em: '2026-12-05T11:00:00+00:00' })).situacao).toBe('refazer');
    expect(etapaDoExtrato(extrato({ classificacao_alterada_em: '2026-12-04T11:00:00+00:00' })).situacao).toBe('na_pasta');
  });
});

describe('situacaoDoMes', () => {
  it('sem extrato = pendente de classificação', () => {
    expect(situacaoDoMes([])).toMatchObject({ situacao: 'pendente', texto: expect.stringMatching(/^Pendente de classificação/) });
    // marcado (sem movimento / outro sistema): sai de pendente; com extrato, valem os extratos
    const marca = { motivo: 'outro_sistema' as const, observacao: ' Domínio antigo ', marcado_em: '2026-12-15T10:00:00Z' };
    expect(situacaoDoMes([], marca)).toMatchObject({ situacao: 'marcado', texto: 'Feito em outro sistema — Domínio antigo', marcacao: marca });
    expect(situacaoDoMes([], { ...marca, motivo: 'sem_movimento', observacao: null }).texto).toBe('Sem movimento');
    expect(situacaoDoMes([extrato()], marca)).toMatchObject({ situacao: 'na_pasta', marcacao: marca });
  });

  it('a empresa fica na situação do extrato mais atrasado e soma o que falta', () => {
    const r = situacaoDoMes([
      extrato(),
      extrato({ statement_id: 's2', status: 'classificacao', sem_classificacao: 4 }),
      extrato({ statement_id: 's3', status: 'classificacao', sem_classificacao: 1 }),
    ]);
    expect(r).toMatchObject({ situacao: 'classificando', texto: 'Faltam 5 lançamentos a classificar', faltam: 5 });
    expect(r.extratos.map((e) => e.etapa.situacao)).toEqual(['na_pasta', 'classificando', 'classificando']);
  });

  it('todos gerados e na pasta = preenchido 100%; um fora da pasta segura o mês', () => {
    expect(situacaoDoMes([extrato(), extrato({ statement_id: 's2' })]).texto).toBe('Preenchido 100% — arquivo na pasta');
    expect(situacaoDoMes([extrato(), extrato({ statement_id: 's2', na_pasta_em: null })]).situacao).toBe('gerado');
    expect(situacaoDoMes([extrato({ na_pasta_em: null }), extrato({ status: 'revisao' })]).situacao).toBe('falta_gerar');
  });
});

describe('mesesEntre', () => {
  it('vira o ano', () => {
    expect(mesesEntre('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(mesesEntre('2026-05', '2026-05')).toEqual(['2026-05']);
  });
});

describe('nomeNaPasta', () => {
  const p = (x: Partial<PendentePasta> = {}): PendentePasta => ({
    export_id: 'e1',
    statement_id: 's1',
    client_id: 'c1',
    razao_social: 'GG CONFECÇÕES LTDA',
    dominio_code: '105',
    competencia: '2026-11',
    banco_conta_contabil: '10002',
    period_start: '2026-11-01',
    period_end: '2026-11-30',
    filename: '(105) Dominio 11-2026.txt',
    storage_path: 'esc/s1/(105) Dominio 11-2026.txt',
    sha256: 'abc',
    gerado_em: '2026-12-05T10:00:00+00:00',
    extratos_no_mes: 1,
    mesma_conta_no_mes: 1,
    ...x,
  });

  it('como o escritório nomeava: código, mês e 1ª palavra da razão social', () => {
    expect(nomeNaPasta(p())).toBe('(105) Dominio 11-2026 GG.txt');
  });

  it('mais de um extrato no mês: conta do banco; mesma conta: os dias', () => {
    expect(nomeNaPasta(p({ extratos_no_mes: 2 }))).toBe('(105) Dominio 11-2026 GG - conta 10002.txt');
    expect(nomeNaPasta(p({ extratos_no_mes: 2, mesma_conta_no_mes: 2, period_end: '2026-11-15' }))).toBe(
      '(105) Dominio 11-2026 GG - conta 10002 - 01 a 15.txt',
    );
  });

  it('tira o que o Windows não aceita no nome', () => {
    expect(nomeNaPasta(p({ razao_social: 'R. QUINTINO ME' }))).toBe('(105) Dominio 11-2026 R.txt');
    expect(nomeNaPasta(p({ razao_social: 'A/B:C* COMERCIO' }))).toBe('(105) Dominio 11-2026 ABC.txt');
    expect(nomeNaPasta(p({ razao_social: '' }))).toBe('(105) Dominio 11-2026.txt');
    // ".." o PC recusa: vira um ponto só
    expect(nomeNaPasta(p({ razao_social: 'J..R COMERCIO' }))).toBe('(105) Dominio 11-2026 J.R.txt');
  });
});

describe('nomeDoExtratoNaPasta (o original ao lado do arquivo do Domínio)', () => {
  const e = (x: Partial<ExtratoPendente> = {}): ExtratoPendente => ({
    statement_id: 's1',
    client_id: 'c1',
    razao_social: 'GG CONFECÇÕES LTDA',
    dominio_code: '105',
    competencia: '2026-11',
    banco_conta_contabil: '10002',
    period_start: '2026-11-01',
    period_end: '2026-11-30',
    arquivo_nome: 'Extrato Itau Novembro.PDF',
    formato: 'pdf',
    extratos_no_mes: 1,
    mesma_conta_no_mes: 1,
    ...x,
  });

  it('mesmo nome do arquivo do Domínio, com "Extrato" e a extensão do original', () => {
    expect(nomeDoExtratoNaPasta(e())).toBe('(105) Extrato 11-2026 GG.pdf');
    expect(nomeDoExtratoNaPasta(e({ arquivo_nome: 'itau.ofx', formato: 'ofx' }))).toBe('(105) Extrato 11-2026 GG.ofx');
    expect(nomeDoExtratoNaPasta(e({ extratos_no_mes: 2, mesma_conta_no_mes: 2, period_end: '2026-11-15' }))).toBe(
      '(105) Extrato 11-2026 GG - conta 10002 - 01 a 15.pdf',
    );
  });

  it('nunca .txt (na pasta, .txt é arquivo do Domínio): extrato em .txt vai como .csv', () => {
    expect(nomeDoExtratoNaPasta(e({ arquivo_nome: 'extrato.txt', formato: 'csv' }))).toBe('(105) Extrato 11-2026 GG.csv');
    expect(extensaoDoOriginal('controle.xlsm', 'xlsx')).toBe('xlsm');
    expect(extensaoDoOriginal('sem extensao', 'pdf')).toBe('pdf');
    expect(extensaoDoOriginal('arquivo.exe', 'xls')).toBe('xls');
    expect(extensaoDoOriginal('arquivo.exe', 'txt')).toBe('csv');
    expect(extensaoDoOriginal('arquivo.exe', null)).toBeNull();
    expect(nomeDoExtratoNaPasta(e({ arquivo_nome: 'x.bin', formato: 'bin' }))).toBeNull();
  });

  it('arquivo do Domínio já na pasta: o original vai com o nome dele, mesmo que a contagem do mês tenha mudado', () => {
    // foi para a pasta quando era o único extrato do mês; depois chegou outro
    const depois = { extratos_no_mes: 2 };
    expect(nomeDoExtratoNaPasta(e({ ...depois, dominio_na_pasta_nome: '11-2026\\(105) Dominio 11-2026 GG.txt' }))).toBe(
      '(105) Extrato 11-2026 GG.pdf',
    );
    expect(nomeDoExtratoNaPasta(e({ dominio_na_pasta_nome: '(105) Dominio 11-2026 GG - conta 10002 (1).txt' }))).toBe(
      '(105) Extrato 11-2026 GG - conta 10002 (1).pdf',
    );
    // feito à mão, fora do padrão, de outro mês ou de outro código: o nome calculado
    for (const naPasta of [
      '11-2026\\(105) Dominio 11.2026 GG.txt',
      '11-2026\\(105) Dominio 10-2026 GG.txt',
      '11-2026\\(105) Dominio 11-2026 GG..txt',
      '11-2026\\(20) Dominio 11-2026 GG.txt',
      'Dominio GG novembro.txt',
    ]) {
      expect(nomeDoExtratoNaPasta(e({ ...depois, dominio_na_pasta_nome: naPasta }))).toBe(
        '(105) Extrato 11-2026 GG - conta 10002.pdf',
      );
    }
  });
});
