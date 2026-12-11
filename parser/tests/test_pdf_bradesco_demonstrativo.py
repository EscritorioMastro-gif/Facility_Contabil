"""Bradesco "DEMONSTRATIVO MENSAL - CONTA CORRENTE" (o extrato antigo: colunas
DATA/HISTÓRICO/DOCTO/CRÉDITO/DÉBITO/SALDO).

O PDF é gerado aqui com dados fictícios, nas posições do extrato real, com o
que tornava esse layout ilegível para o leitor genérico: data com ano de 2
dígitos só no 1º lançamento do dia, complemento do histórico na linha de baixo
(inclusive um "16,15%" e o dia do Pix sozinho numa linha) e o sentido só pela
coluna do valor (crédito/débito, sem sinal).
"""

from __future__ import annotations

import io

from app.parsers.bradesco import eh_demonstrativo_mensal, eh_extrato_bradesco
from app.parsers.pdf import (
    _ler_pdf,
    _parse_bradesco_demonstrativo_pdf,
    _parse_signed_pdf,
    parse_pdf,
)

_H = 842  # altura A4 em pontos

# (data, histórico, docto, crédito, débito, saldo) — só histórico = complemento
_PAGINA_1 = [
    ("28/08/26", "SALDO ANTERIOR", "", "", "", "100,00"),
    ("01/09/26", "ENCARGOS LIMITE DE CRED", "1111111", "", "20,00", ""),
    ("", "ENCARGO - 16,15%", "", "", "", ""),
    ("", "IOF S/ UTILIZACAO LIMITE", "1111111", "", "1,50", "78,50"),
    ("03/09/26", "PIX RECEBIDO", "2222222", "1.500,00", "", ""),
    ("", "REM: 12.345.678 FULANO DE", "", "", "", ""),
    ("", "03/09", "", "", "", ""),
    ("", "APLIC.INVEST FACIL", "3333333", "", "1.600,00", "-21,50"),
    ("05/09/26", "PIX RECEBIDO", "5555555", "250,00", "", ""),
]
_PAGINA_2 = [
    ("", "REM: CLIENTE BETA LTDA 05/09", "", "", "", ""),  # complemento do último da página 1
    ("", "RESGATE INVEST FACIL", "3333333", "21,50", "", ""),
    ("", "TARIFA BANCARIA", "44444", "", "45,00", "205,00"),
    ("", "CESTA PJ FACIL 1", "", "", "", ""),
    ("", "TOTAL DA MOVIMENTAÇÃO", "", "1.771,50", "1.666,50", "205,00"),
]

_ESPERADO = [
    ("2026-09-01", "saida", 2000, "ENCARGOS LIMITE DE CRED ENCARGO - 16,15%"),
    ("2026-09-01", "saida", 150, "IOF S/ UTILIZACAO LIMITE"),
    ("2026-09-03", "entrada", 150000, "PIX RECEBIDO REM: 12.345.678 FULANO DE 03/09"),
    ("2026-09-03", "saida", 160000, "APLIC.INVEST FACIL"),
    ("2026-09-05", "entrada", 25000, "PIX RECEBIDO REM: CLIENTE BETA LTDA 05/09"),
    ("2026-09-05", "entrada", 2150, "RESGATE INVEST FACIL"),
    ("2026-09-05", "saida", 4500, "TARIFA BANCARIA CESTA PJ FACIL 1"),
]


def _pdf(paginas: list[list[tuple]], cabecalho_em_toda_pagina: bool = True) -> bytes:
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(595, _H))

    def txt(x: float, top: float, s: str, como: str = "esq") -> None:
        if s:
            desenha = {"esq": c.drawString, "dir": c.drawRightString, "meio": c.drawCentredString}[como]
            desenha(x, _H - top - 7, s)

    for n, pagina in enumerate(paginas):
        c.setFont("Helvetica", 8)
        txt(246, 50, "Agência:0000 Conta:12345-6")
        txt(204, 58, "DEMONSTRATIVO MENSAL - CONTA CORRENTE")
        topo = 82.0
        if n == 0 or cabecalho_em_toda_pagina:
            for x, s in ((14, "DATA"), (69, "HISTÓRICO"), (225, "DOCTO"), (293, "CRÉDITO"), (395, "DÉBITO"), (498, "SALDO")):
                txt(x, 74, s)
        for data, hist, doc, cred, deb, saldo in pagina:
            txt(14, topo, data)
            txt(69, topo, hist)
            txt(240, topo, doc, "meio")
            txt(361, topo, cred, "dir")
            txt(460, topo, deb, "dir")
            txt(564, topo, saldo, "dir")
            topo += 8
        if n == len(paginas) - 1:
            txt(166, topo + 16, "EXTRATO PARA SIMPLES CONFERÊNCIA - SUJEITO A ALTERAÇÕES")
            txt(227, topo + 24, "Quinta, 01 de outubro de 2026, 10:00:00")
        c.showPage()
    c.save()
    return buf.getvalue()


def _lido(conteudo: bytes):
    texto, palavras = _ler_pdf(conteudo, None)
    return texto, _parse_bradesco_demonstrativo_pdf(texto, palavras)


def _resumo(r) -> list[tuple]:
    return [(t.date, t.direction, t.amount_cents, t.description) for t in r.transactions]


def test_reconhece_o_layout():
    texto, _ = _ler_pdf(_pdf([_PAGINA_1, _PAGINA_2]), None)
    assert eh_demonstrativo_mensal(texto)
    assert eh_extrato_bradesco(texto)  # o dia do Pix sai da descrição (sem_dia_no_fim)


def test_le_cada_lancamento_pela_coluna():
    texto, r = _lido(_pdf([_PAGINA_1, _PAGINA_2]))
    assert _resumo(r) == _ESPERADO
    assert [t.raw["doc"] for t in r.transactions] == [
        "1111111", "1111111", "2222222", "3333333", "5555555", "3333333", "44444",
    ]
    # saldo e TOTAL da movimentação conferem: nenhum aviso além do padrão do PDF
    assert len(r.warnings) == 1 and "menos precisa" in r.warnings[0]
    # o leitor genérico (antes) não achava a data de 2 dígitos
    assert len(_parse_signed_pdf(texto).transactions) < len(_ESPERADO)


def test_pagina_sem_o_cabecalho_da_tabela_usa_as_colunas_da_anterior():
    _, r = _lido(_pdf([_PAGINA_1, _PAGINA_2], cabecalho_em_toda_pagina=False))
    assert _resumo(r) == _ESPERADO


def test_parse_pdf_tira_o_dia_do_pix():
    r = parse_pdf(_pdf([_PAGINA_1, _PAGINA_2]))
    descricoes = [t.description for t in r.transactions]
    assert descricoes[2] == "PIX RECEBIDO REM: 12.345.678 FULANO DE"
    assert descricoes[4] == "PIX RECEBIDO REM: CLIENTE BETA LTDA"
    assert r.account_id == "123456"


def test_avisa_quando_o_saldo_impresso_nao_bate():
    # um valor lido diferente do que o banco somou (IOF 2,50 com o saldo do dia de 1,50)
    pagina = [linha if linha[4] != "1,50" else (*linha[:4], "2,50", linha[5]) for linha in _PAGINA_1]
    _, r = _lido(_pdf([pagina, _PAGINA_2]))
    assert len(r.transactions) == len(_ESPERADO)
    avisos = " ".join(r.warnings)
    # só o dia errado: o saldo impresso recomeça a conta dos dias seguintes
    assert "saldo impresso" in avisos and "1 dia(s)" in avisos
    assert "TOTAL DA MOVIMENTAÇÃO" in avisos


def test_avisa_quando_o_total_nao_bate():
    pagina = [linha if not linha[1].startswith("TOTAL") else (*linha[:3], "1.771,50", "1.000,00", linha[5]) for linha in _PAGINA_2]
    _, r = _lido(_pdf([_PAGINA_1, pagina]))
    assert "TOTAL DA MOVIMENTAÇÃO" in " ".join(r.warnings)


def test_dois_meses_no_mesmo_pdf_le_os_dois():
    # cada mês tem o seu SALDO ANTERIOR e o seu TOTAL: o 1º TOTAL não encerra a leitura
    outubro = [
        ("30/09/26", "SALDO ANTERIOR", "", "", "", "205,00"),
        ("01/10/26", "PIX RECEBIDO", "6666666", "100,00", "", "305,00"),
        ("", "REM: CLIENTE GAMA 01/10", "", "", "", ""),
        ("", "TOTAL DA MOVIMENTAÇÃO", "", "100,00", "0,00", "305,00"),
    ]
    _, r = _lido(_pdf([_PAGINA_1, _PAGINA_2, outubro]))
    assert _resumo(r) == [*_ESPERADO, ("2026-10-01", "entrada", 10000, "PIX RECEBIDO REM: CLIENTE GAMA 01/10")]
    assert len(r.warnings) == 1  # saldo e os dois TOTAIS conferem
