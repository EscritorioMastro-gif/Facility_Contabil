"""Bradesco: o dia do Pix sai do fim da descrição (pedido de 2026-11-30). Dados fictícios."""

from __future__ import annotations

from types import SimpleNamespace

from app.parsers.bradesco import eh_codigo_bradesco, eh_extrato_bradesco, sem_dia_no_fim, sem_ultimos_lancamentos
from app.parsers.ofx import parse_ofx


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
