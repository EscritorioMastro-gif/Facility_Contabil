"""Regressões de layout de PDF encontradas contra extratos reais."""

from __future__ import annotations

from app.parsers.pdf import _bb_unstick, _parse_bb_consultas_pdf, _parse_signed_pdf


def test_c6_cabecalho_e_resumo_do_mes_nao_sao_lancamentos():
    # C6 "Extrato da conta" (2026-12-17): o período da exportação com o cheque
    # especial contratado e o saldo do dia, e o resumo do mês com o total de
    # entradas e saídas, viravam duas entradas no dia 1º. Dados fictícios.
    text = "\n".join(
        [
            "Extrato da conta",
            "EMPRESA FICTICIA LTDA • CNPJ: 11.222.333/0001-44",
            "Agência: 1 • Conta: 123456789",
            "Período da Exportação Cheque Especial contratado Saldo no dia da exportação",
            "01/10/2026 a 31/10/2026 R$ 5.000,00 R$ 3.915,81",
            "Outubro 2026 ( 01/10/2026 - 31/10/2026 ) Entradas: R$ 800,00 • Saídas: R$ 98,86",
            "Data Data",
            "Tipo Descrição Valor",
            "da transação de processamento",
            "01/10 01/10 Saída PIX Pix enviado para FORNECEDOR FICTICIO LTDA -R$ 98,86",
            "01/10 01/10 Entrada PIX Pix recebido de CLIENTE FICTICIO LTDA R$ 700,00",
            "Saldo contábil do dia 01/10/26 R$ 2.268,04",
            "02/10 02/10 Entrada PIX Pix recebido de OUTRO CLIENTE LTDA R$ 100,00",
        ]
    )
    r = _parse_signed_pdf(text)
    assert [(t.date, t.direction, t.amount_cents) for t in r.transactions] == [
        ("2026-10-01", "saida", 9886),
        ("2026-10-01", "entrada", 70000),
        ("2026-10-02", "entrada", 10000),
    ]
    # o total de entradas lido bate com o resumo impresso
    assert sum(t.amount_cents for t in r.transactions if t.direction == "entrada") == 80000


def test_bb_unstick_separa_lote_colado_no_valor():
    # nº de lote/documento colado no valor + saldo (visto no BB "Consultas")
    line = "01/07/2026  0000 13105144 Pix - Enviado  70.10110.000,00 D10.000,13 C"
    out = _bb_unstick(line)
    assert "70.101 10.000,00 D 10.000,13 C" in out


def test_bb_consultas_pega_o_valor_nao_o_saldo():
    # o valor da linha é 10.000,00 D (saída); 10.000,13 C é o SALDO — não pode
    # ser lido como uma entrada.
    text = "\n".join(
        [
            "Consultas - Extrato de conta corrente",
            "Ag. origem  Lote  Documento  Hist  Dt. balancete",
            "01/07/2026  0000 13105144 Pix - Enviado  70.10110.000,00 D10.000,13 C",
            "            01/07 08:13 30 043 214 WESLEY FABRICIO",
            "05/07/2026  0000 13200000 Tarifa Pacote  50,00 D9.950,13 C",
        ]
    )
    r = _parse_bb_consultas_pdf(text)
    assert len(r.transactions) == 2
    pix, tarifa = r.transactions
    assert pix.direction == "saida"
    assert pix.amount_cents == 1_000_000  # R$ 10.000,00
    assert tarifa.direction == "saida"
    assert tarifa.amount_cents == 5_000
    # nenhuma entrada fantasma vinda do saldo
    assert all(t.direction == "saida" for t in r.transactions)


def test_bb_consultas_sem_o_documento_e_com_o_complemento_depois_de_linha_em_branco():
    # "Pix - Enviado      70.101": o número é a coluna Documento; o complemento
    # pode vir depois de linhas em branco (dados fictícios)
    text = "\n".join(
        [
            "Consultas - Extrato de conta corrente",
            "Dt. balancete Dt. movimento Ag. origem Lote Histórico Documento Valor R$ Saldo",
            " 01/07/2026       0000 13105144 Pix - Enviado      70.101 100,00 D",
            "                         01/07 08:13 FULANO DE TAL",
            " 13/07/2026       0000 13105109 Pagamento de Boleto 71.301 344,73 D 3.908,62 C",
            "",
            "",
            "                         EMPRESA FICTICIA LTDA",
        ]
    )
    r = _parse_bb_consultas_pdf(text)
    assert [t.description for t in r.transactions] == [
        "Pix - Enviado - 01/07 08:13 FULANO DE TAL",
        "Pagamento de Boleto - EMPRESA FICTICIA LTDA",
    ]
