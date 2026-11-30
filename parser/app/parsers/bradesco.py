"""
Bradesco: nos Pix o banco escreve, no fim da descrição, o dia em que o Pix foi
feito ("PIX ENVIADO DES: FULANO DE TAL 05/09"). O lançamento já tem a data
dele (a do banco, coluna Data), e com o dia no texto a memória da
classificação nunca reconhece o mesmo Pix em outro dia — pedido do usuário em
2026-11-30: tirar o dia do fim da descrição.

Só depende de `re`: as funções recebem qualquer coisa com `.description`.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Protocol

# "Extrato de: Ag: 263 | CC: 0126203-3" — o cabeçalho do Net Empresa (o nome do
# banco é só o logo, imagem: não vem no texto)
_AG_CC = re.compile(r"\bAg:\s*\d+\s*\|\s*CC:\s*[\d.\-]+", re.IGNORECASE)
_NOME = re.compile(r"\bbradesco\b", re.IGNORECASE)
# " 05/09" no fim da descrição: dia 01–31 / mês 01–12
_DIA_NO_FIM = re.compile(r"\s+(?:0[1-9]|[12]\d|3[01])/(?:0[1-9]|1[0-2])\s*$")

# OFX: código do banco (BANKID) — 237, às vezes com zero na frente
CODIGO_BRADESCO = "237"


class _ComDescricao(Protocol):
    description: str


def eh_extrato_bradesco(texto: str) -> bool:
    """O texto do PDF é de extrato do Bradesco? O "Ag: | CC:" do cabeçalho, ou o
    nome do banco no começo do texto (no corpo pode ser só uma TED pro Bradesco)."""
    return bool(_AG_CC.search(texto)) or bool(_NOME.search(texto[:600]))


def eh_codigo_bradesco(bank_id: str | None) -> bool:
    return (bank_id or "").strip().lstrip("0") == CODIGO_BRADESCO


# Depois do "Total" do período, o PDF do Net Empresa traz "Últimos Lançamentos"
# (o que entrou até o dia em que o extrato foi tirado) e "Saldos Invest Fácil".
# Não são do período: no extrato de 09/2026 tirado em 25/11 vieram 7 linhas de
# 23 a 25/11, que iriam de novo no extrato de novembro (2026-11-30).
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


def sem_dia_no_fim(transacoes: Iterable[_ComDescricao]) -> None:
    """Tira o "DD/MM" do fim da descrição (nunca deixa a descrição vazia)."""
    for t in transacoes:
        nova = _DIA_NO_FIM.sub("", t.description)
        if nova.strip():
            t.description = nova
