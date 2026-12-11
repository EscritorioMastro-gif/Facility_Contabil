"""
Bradesco: nos Pix o banco escreve, no fim da descrição, o dia em que o Pix foi
feito ("PIX ENVIADO DES: FULANO DE TAL 05/09"). O lançamento já tem a data
dele (a do banco, coluna Data), e com o dia no texto a memória da
classificação nunca reconhece o mesmo Pix em outro dia — pedido do usuário em
2026-11-30: tirar o dia do fim da descrição.

Só depende de `re` (e dos tipos do resultado): sem_dia_no_fim recebe qualquer
coisa com `.description`.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Protocol

from ..schemas import NormalizedTransaction, ParseResult

# "Extrato de: Ag: 263 | CC: 0126203-3" — o cabeçalho do Net Empresa (o nome do
# banco é só o logo, imagem: não vem no texto)
_AG_CC = re.compile(r"\bAg:\s*\d+\s*\|\s*CC:\s*[\d.\-]+", re.IGNORECASE)
# "... | CC: 0126203-3 | Entre 01/09/2026 e 30/09/2026" — o período do extrato
# (o leitor de PDF não conhece esse "Entre ... e ...": só "Período: ...")
_ENTRE = re.compile(r"\|\s*Entre\s+(\d{2})/(\d{2})/(\d{4})\s+e\s+(\d{2})/(\d{2})/(\d{4})", re.IGNORECASE)
_NOME = re.compile(r"\bbradesco\b", re.IGNORECASE)
# " 05/09" no fim da descrição: dia 01–31 / mês 01–12
_DIA_NO_FIM = re.compile(r"\s+(?:0[1-9]|[12]\d|3[01])/(?:0[1-9]|1[0-2])\s*$")

# OFX: código do banco (BANKID) — 237, às vezes com zero na frente
CODIGO_BRADESCO = "237"


class _ComDescricao(Protocol):
    description: str


# o extrato antigo: "DEMONSTRATIVO MENSAL - CONTA CORRENTE", colunas DATA
# HISTÓRICO DOCTO CRÉDITO DÉBITO SALDO (lido pelas posições em pdf.py). O nome
# do banco também não vem no texto; o "INVEST FACIL"/"CESTA PJ FACIL" sim.
_DEMONSTRATIVO = re.compile(r"DEMONSTRATIVO\s+MENSAL\s*-\s*CONTA\s+CORRENTE", re.IGNORECASE)
_DEMONSTRATIVO_COLUNAS = re.compile(
    r"\bDATA\s+HIST[ÓO]RICO\s+DOCTO\.?\s+CR[ÉE]DITO\s+D[ÉE]BITO\s+SALDO\b", re.IGNORECASE
)


def eh_demonstrativo_mensal(texto: str) -> bool:
    return bool(_DEMONSTRATIVO.search(texto)) and bool(_DEMONSTRATIVO_COLUNAS.search(texto))


def eh_extrato_bradesco(texto: str) -> bool:
    """O texto do PDF é de extrato do Bradesco? O "Ag: | CC:" do cabeçalho, ou o
    nome do banco no começo do texto (no corpo pode ser só uma TED pro Bradesco),
    ou o "Demonstrativo mensal" antigo."""
    return bool(_AG_CC.search(texto)) or bool(_NOME.search(texto[:600])) or eh_demonstrativo_mensal(texto)


def eh_codigo_bradesco(bank_id: str | None) -> bool:
    return (bank_id or "").strip().lstrip("0") == CODIGO_BRADESCO


# Depois do "Total" do período, o PDF do Net Empresa traz "Últimos Lançamentos"
# (o que entrou até o dia em que o extrato foi tirado) e "Saldos Invest Fácil".
# Nem tudo ali é do período: no extrato de 09/2026 tirado em 25/11 vieram 7
# linhas de 23 a 25/11, que iriam de novo no extrato de novembro (2026-11-30).
# Mas pode ser: no extrato de 01/07 a 31/07 tirado em 03/08 o dia 31/07 inteiro
# veio só nessa seção (o Total do período parou em 29/07) — ver
# com_ultimos_do_periodo (2026-12-07).
_ULTIMOS = re.compile(r"^[ \t]*[ÚU]ltimos\s+Lan[çc]amentos[ \t]*$", re.IGNORECASE | re.MULTILINE)
_ULTIMOS_PALAVRA = re.compile(r"^[ÚU]ltimos$", re.IGNORECASE)
_LANCAMENTOS_PALAVRA = re.compile(r"^Lan[çc]amentos$", re.IGNORECASE)


def sem_ultimos_lancamentos(texto: str, paginas: list[list[dict]]) -> tuple[str, list[list[dict]]] | None:
    """O texto e as palavras (por página) só até o título "Últimos Lançamentos".
    None se o extrato não tem essa seção."""
    m = _ULTIMOS.search(texto)
    if not m:
        return None
    cortadas = paginas
    for i, pagina in enumerate(paginas):
        titulo = next(
            (
                w
                for j, w in enumerate(pagina)
                if _ULTIMOS_PALAVRA.match(w["text"])
                and any(
                    _LANCAMENTOS_PALAVRA.match(x["text"]) and abs(x["top"] - w["top"]) < 2 and x["x0"] > w["x0"]
                    for x in pagina[j + 1 : j + 4]
                )
            ),
            None,
        )
        if titulo is not None:
            cortadas = [*paginas[:i], [w for w in pagina if w["top"] < titulo["top"] - 1]]
            break
    return texto[: m.start()], cortadas


def _chave(t: NormalizedTransaction) -> tuple[str, str, int]:
    return (t.date, t.direction, t.amount_cents)


def periodo_do_cabecalho(texto: str) -> tuple[str, str] | None:
    """O "Entre 01/09/2026 e 30/09/2026" do cabeçalho, em ISO (início, fim)."""
    m = _ENTRE.search(texto)
    if not m:
        return None
    d1, m1, a1, d2, m2, a2 = m.groups()
    return f"{a1}-{m1}-{d1}", f"{a2}-{m2}-{d2}"


def com_ultimos_do_periodo(texto: str, lido: ParseResult, completo: ParseResult) -> ParseResult:
    """`texto`: o do PDF inteiro; `lido`: o extrato cortado no título "Últimos
    Lançamentos"; `completo`: o documento inteiro lido. Devolve `lido` + os
    lançamentos da seção que caem dentro do período impresso no cabeçalho
    ("Entre 01/07/2026 e 31/07/2026"); os que passam do fim ficam de fora (são
    do extrato do mês seguinte).

    Sem período impresso, não dá pra saber o que é do período: fica só `lido`.
    Se o documento inteiro leu o começo diferente do cortado, não dá pra saber
    quais são os da seção: fica só `lido`, com um aviso se o inteiro viu
    lançamento depois do último do período dentro dele."""
    periodo = periodo_do_cabecalho(texto)
    ini, fim = periodo if periodo else (lido.declared_start or "", lido.declared_end)
    if fim is None:
        return lido
    n = len(lido.transactions)
    if [_chave(t) for t in completo.transactions[:n]] != [_chave(t) for t in lido.transactions]:
        ultimo = max((t.date for t in lido.transactions), default="")
        if any(ultimo < t.date <= fim for t in completo.transactions):
            return lido.model_copy(
                update={
                    "warnings": [
                        *lido.warnings,
                        "o PDF do Bradesco tem lançamentos do período na seção \"Últimos "
                        "Lançamentos\" que não consegui ler — confira os últimos dias do "
                        "período ou use o OFX/CSV",
                    ]
                }
            )
        return lido
    dentro = [t for t in completo.transactions[n:] if ini <= t.date <= fim]
    if not dentro:
        return lido
    return lido.model_copy(update={"transactions": [*lido.transactions, *dentro]})


def sem_dia_no_fim(transacoes: Iterable[_ComDescricao]) -> None:
    """Tira o "DD/MM" do fim da descrição (nunca deixa a descrição vazia)."""
    for t in transacoes:
        nova = _DIA_NO_FIM.sub("", t.description)
        if nova.strip():
            t.description = nova
