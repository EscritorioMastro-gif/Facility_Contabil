"""Bradesco: o dia do Pix sai do fim da descrição (pedido de 2026-11-30). Dados fictícios."""

from __future__ import annotations

from types import SimpleNamespace

from app.parsers.bradesco import (
    com_ultimos_do_periodo,
    eh_codigo_bradesco,
    eh_extrato_bradesco,
    periodo_do_cabecalho,
    sem_dia_no_fim,
    sem_ultimos_lancamentos,
)
from app.parsers.ofx import parse_ofx
from app.parsers.pdf import _parse_signed_pdf
from app.schemas import NormalizedTransaction, ParseResult


def _descricoes(*textos: str) -> list[str]:
    ts = [SimpleNamespace(description=t) for t in textos]
    sem_dia_no_fim(ts)
    return [t.description for t in ts]


def test_tira_o_dia_do_fim_e_so_ele():
    assert _descricoes(
        "PIX RECEBIDO REM: Fulano de Tal 01/09",
        "PIX ENVIADO DES: FULANO DE TAL 05/09",
        # a data caiu sozinha na linha de baixo da célula
        "PIX QR CODE DINAMICO DES: SUPERMERCADO FICTICIO 29/09 ",
        # sem data, ou data no meio, ou número que não é data: fica igual
        "TED-TRANSF ELET DISPON REMET.EMPRESA FICTICIA",
        "PAGTO ELETRON COBRANCA PAG COBRANCA NET EMPRESA 7",
        "BOLETO 05/09 FORNECEDOR",
        "TARIFA 32/13",
        # só a data: não deixa a descrição vazia
        "05/09",
    ) == [
        "PIX RECEBIDO REM: Fulano de Tal",
        "PIX ENVIADO DES: FULANO DE TAL",
        "PIX QR CODE DINAMICO DES: SUPERMERCADO FICTICIO",
        "TED-TRANSF ELET DISPON REMET.EMPRESA FICTICIA",
        "PAGTO ELETRON COBRANCA PAG COBRANCA NET EMPRESA 7",
        "BOLETO 05/09 FORNECEDOR",
        "TARIFA 32/13",
        "05/09",
    ]


def test_reconhece_o_extrato_do_bradesco():
    assert eh_extrato_bradesco("Extrato de: Ag: 263 | CC: 0123456-7 | Entre 01/09/2026 e 30/09/2026")
    assert eh_extrato_bradesco("Bradesco Net Empresa\nExtrato Mensal / Por Período")
    assert not eh_extrato_bradesco("Banco do Brasil\nExtrato de conta corrente\nAgência 1234-5 Conta 6789-0")
    # "Bradesco" só no corpo (uma TED pro Bradesco no extrato de outro banco) não conta
    assert not eh_extrato_bradesco("Itaú Unibanco\n" + "x" * 700 + "\nTED BRADESCO FULANO 05/09")
    assert eh_codigo_bradesco("237") and eh_codigo_bradesco("0237")
    assert not eh_codigo_bradesco("341") and not eh_codigo_bradesco(None)


def _ofx(bank_id: str) -> bytes:
    return f"""OFXHEADER:100
DATA:OFXSGML
VERSION:102
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS>
<BANKACCTFROM><BANKID>{bank_id}</BANKID><ACCTID>12345-6</ACCTID></BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20260908000000[-3:BRT]</DTPOSTED><TRNAMT>-1500.00</TRNAMT><FITID>a1</FITID><MEMO>PIX ENVIADO DES: FULANO DE TAL 05/09</MEMO></STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>
""".encode()


def test_ofx_do_bradesco_tambem_sai_sem_o_dia():
    assert parse_ofx(_ofx("0237")).transactions[0].description == "PIX ENVIADO DES: FULANO DE TAL"
    # outro banco: a descrição fica como veio
    assert parse_ofx(_ofx("0341")).transactions[0].description == "PIX ENVIADO DES: FULANO DE TAL 05/09"


def _w(texto: str, x0: float, top: float) -> dict:
    return {"text": texto, "x0": x0, "x1": x0 + 5 * len(texto), "top": top, "bottom": top + 8}


# o fim do extrato de setembro tirado em 25/11: Total do período, depois os
# lançamentos até o dia em que o extrato foi tirado e os saldos do Invest Fácil
_TEXTO = """   Extrato de: Ag: 263 | CC: 0123456-7 | Entre 01/09/2026 e 30/09/2026
   30/09/2026   PIX QR CODE DINAMICO                1600490              -50,00     6.476,17
                DES: FULANO DE TAL 30/09
   Total                                                    48.277,65  -41.801,48   6.476,17
   Os dados acima têm como base 25/11/2026 às 16h32 e estão sujeitos a alterações.

   Últimos Lançamentos

   24/11/2026   PIX RECEBIDO                         400428     187,44             3.522,45
                REM: Fulano de Tal 24/11
   Saldos Invest Fácil / Plus
"""


def test_corta_os_ultimos_lancamentos_no_texto_e_nas_palavras():
    p1 = [_w("30/09/2026", 40, 100), _w("PIX", 100, 100), _w("-50,00", 440, 100)]
    p3 = [
        _w("Total", 40, 60),
        _w("Últimos", 40, 120),
        _w("Lançamentos", 80, 120),
        _w("24/11/2026", 40, 160),
        _w("187,44", 360, 160),
    ]
    corte = sem_ultimos_lancamentos(_TEXTO, [p1, [], p3, [_w("SALDO", 40, 50)]])
    assert corte is not None
    texto, paginas = corte
    assert "Total" in texto and "Últimos" not in texto and "24/11/2026" not in texto
    # páginas antes ficam inteiras; a do título só até ele; as seguintes saem
    assert paginas == [p1, [], [_w("Total", 40, 60)]]


def test_sem_a_secao_nada_muda():
    assert sem_ultimos_lancamentos("Extrato de: Ag: 263 | CC: 1\n01/09/2026 PIX 10,00", [[]]) is None
    # "últimos lançamentos" no meio de uma linha (descrição) não é o título da seção
    assert sem_ultimos_lancamentos("01/09/2026 AJUSTE ULTIMOS LANCAMENTOS DO MES 10,00", [[]]) is None


# --- "Últimos Lançamentos" dentro do período (2026-12-07) ------------------- #
# Extrato de 01/07 a 31/07 tirado em 03/08: o Total do período parou em 29/07 e
# o dia 31/07 veio só na seção "Últimos Lançamentos". O OFX do mesmo extrato
# tem os três lançamentos de 31/07; o PDF tem que ter também. Mesmo desenho do
# PDF do Net Empresa, dados fictícios.
_JULHO = """   Extrato de: Ag: 263 | CC: 0123456-7 | Entre 01/07/2026 e 31/07/2026

   Data    Lançamento             Dcto.     Crédito (R$) Débito (R$) Saldo (R$)
   30/06/2026 SALDO ANTERIOR                                          1.000,00
   01/07/2026 RENTAB.INVEST FACILCRED* 1111111  0,20                  1.000,20
           PAGTO ELETRON COBRANCA
                                  58                      -100,00     900,20
           EMPRESA FICTICIA LTDA
   29/07/2026 RENTAB.INVEST FACILCRED* 2222222  0,06                   900,26
           PIX ENVIADO
                                  1302204                  -64,18     836,08
           DES: Fulano de Tal 29/07
   Total                                      0,26        -164,18     836,08
   Os dados acima têm como base 03/08/2026 às 15h44 e estão sujeitos a alterações.
   Últimos Lançamentos
    Data    Lançamento             Dcto.    Crédito (R$) Débito (R$) Saldo (R$)
   29/07/2026 SALDO ANTERIOR                                           836,08
   31/07/2026 RENTAB.INVEST FACILCRED* 2222222   0,04                  836,12
           TARIFA REGISTRO COBRANCA
                                  9059044                    -1,80     834,32
           QUANDO DO REGISTRO 00000001
           PIX QR CODE DINAMICO
                                  801252                   -195,09     639,23
           DES: ORGAO PUBLICO FICTICIO 31/07
   Total                                         0,04        -196,89   639,23
   Saldos Invest Fácil / Plus
    Data    Histórico                                                Valor (R$)
   30/07/2026 SALDO INVEST FÁCIL                                       835,00
   31/07/2026 SALDO INVEST FÁCIL                                       640,00
"""


def _ler(texto: str) -> ParseResult:
    """O que o parse_pdf faz com o texto (sem as palavras por posição)."""
    corte = sem_ultimos_lancamentos(texto, [[]])
    assert corte is not None
    return com_ultimos_do_periodo(texto, _parse_signed_pdf(corte[0]), _parse_signed_pdf(texto))


def _resumo(r: ParseResult) -> list[tuple[str, str, int]]:
    return [(t.date, t.direction, t.amount_cents) for t in r.transactions]


def test_ultimos_lancamentos_dentro_do_periodo_entram():
    assert _resumo(_ler(_JULHO)) == [
        ("2026-07-01", "entrada", 20),
        ("2026-07-01", "saida", 10_000),
        ("2026-07-29", "entrada", 6),
        ("2026-07-29", "saida", 6_418),
        # da seção "Últimos Lançamentos": 31/07 está dentro de 01/07 a 31/07
        ("2026-07-31", "entrada", 4),
        ("2026-07-31", "saida", 180),
        ("2026-07-31", "saida", 19_509),
    ]


def test_ultimos_lancamentos_depois_do_periodo_continuam_fora():
    # o extrato de setembro tirado em 25/11: o 24/11 é do extrato de novembro
    setembro = _ler(_TEXTO)
    assert [t.date for t in setembro.transactions] == ["2026-09-30"]


def test_periodo_do_cabecalho():
    assert periodo_do_cabecalho(_TEXTO) == ("2026-09-01", "2026-09-30")
    assert periodo_do_cabecalho(_JULHO) == ("2026-07-01", "2026-07-31")
    assert periodo_do_cabecalho("Extrato de: Ag: 263 | CC: 0123456-7") is None
    # "entre" solto numa descrição não é o período
    assert periodo_do_cabecalho("TRANSF ENTRE CONTAS 01/09/2026 e 30/09/2026") is None


_CAB = "Extrato de: Ag: 263 | CC: 0123456-7 | Entre 01/09/2026 e 30/09/2026"


def _t(dia: str, centavos: int, direcao: str = "saida") -> NormalizedTransaction:
    return NormalizedTransaction(date=dia, description="X", amount_cents=centavos, direction=direcao)


def _r(*ts: NormalizedTransaction, ini: str | None = None, fim: str | None = None) -> ParseResult:
    return ParseResult(format="pdf", declared_start=ini, declared_end=fim, transactions=list(ts))


def test_da_secao_so_entra_o_que_cai_no_periodo():
    lido = _r(_t("2026-09-29", 100))
    completo = _r(_t("2026-09-29", 100), _t("2026-09-30", 200), _t("2026-10-01", 300), _t("2026-10-02", 400))
    assert _resumo(com_ultimos_do_periodo(_CAB, lido, completo)) == [
        ("2026-09-29", "saida", 100),
        ("2026-09-30", "saida", 200),
    ]
    # sem o "Entre" no cabeçalho, vale o período que o leitor achou ("Período: ...")
    sem_entre = _r(_t("2026-09-29", 100), ini="2026-09-01", fim="2026-09-30")
    assert len(com_ultimos_do_periodo("", sem_entre, completo).transactions) == 2


def test_sem_periodo_impresso_fica_so_o_cortado():
    lido = _r(_t("2026-09-29", 100))
    completo = _r(_t("2026-09-29", 100), _t("2026-09-30", 200))
    assert com_ultimos_do_periodo("Extrato de: Ag: 263 | CC: 0123456-7", lido, completo) is lido


def test_documento_inteiro_lido_diferente_avisa_em_vez_de_adivinhar():
    lido = _r(_t("2026-09-29", 100))
    # o inteiro leu o começo de outro jeito: não dá pra saber quais são da seção
    completo = _r(_t("2026-09-29", 999), _t("2026-09-30", 200))
    r = com_ultimos_do_periodo(_CAB, lido, completo)
    assert _resumo(r) == _resumo(lido)
    assert any("Últimos" in w for w in r.warnings)
    # e sem nada do período depois do último lido, nem aviso
    so_depois = _r(_t("2026-09-29", 999), _t("2026-10-01", 200))
    assert com_ultimos_do_periodo(_CAB, lido, so_depois) is lido
