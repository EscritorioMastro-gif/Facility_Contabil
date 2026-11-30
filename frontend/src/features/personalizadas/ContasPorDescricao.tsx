import { useMemo, useState } from 'react';
import { Paginacao, usePaginacao } from '@/components/Paginacao';
import { TabelaRolavel } from '@/components/TabelaRolavel';
import { Segmented, Vazio } from '@/components/ui';
import { chaveDescricao } from './descricao';
import { NOME_LADO, type Lado, type LancamentoPersonalizado } from './tipos';
import type { Rascunho } from './usePersonalizadaDraft';

type Grupo = {
  chave: string;
  /** como está escrito na planilha (a primeira vez que aparece) */
  rotulo: string;
  ids: string[];
  /** contas diferentes que os lançamentos da descrição têm agora ('' = sem conta) */
  contas: string[];
  /** a conta veio da memória e ninguém mexeu: 'memoria' ou 'conferir' */
  daMemoria: 'memoria' | 'conferir' | null;
};

type Filtro = 'todas' | 'sem_conta';

/**
 * Aba "Contas débito" / "Contas crédito": cada descrição da planilha aparece
 * UMA vez, com quantos lançamentos tem. A conta digitada vale pra
 * todos os lançamentos (ativos) dela. Pra dar outra conta a um lançamento só,
 * é na aba Todos.
 */
export function ContasPorDescricao({
  lado,
  lancamentos,
  get,
  onConta,
}: {
  lado: Lado;
  lancamentos: LancamentoPersonalizado[];
  get: (id: string) => Rascunho;
  onConta: (ids: string[], conta: string) => void;
}) {
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const campo = lado === 'debito' ? 'conta_debito' : 'conta_credito';

  const grupos = useMemo(() => {
    const m = new Map<string, Grupo & { set: Set<string>; origens: Set<string>; mexeu: boolean }>();
    for (const l of lancamentos) {
      const d = get(l.id);
      if (d.ignorado) continue;
      const texto = (lado === 'debito' ? l.descricao_debito : l.descricao_credito) ?? '';
      const chave = chaveDescricao(texto);
      let g = m.get(chave);
      if (!g) {
        g = { chave, rotulo: texto.trim(), ids: [], contas: [], daMemoria: null, set: new Set(), origens: new Set(), mexeu: false };
        m.set(chave, g);
      }
      g.ids.push(l.id);
      g.set.add(d[campo].trim());
      const original = (lado === 'debito' ? l.conta_debito : l.conta_credito) ?? '';
      if (d[campo].trim() !== original) g.mexeu = true;
      g.origens.add(lado === 'debito' ? l.origem_debito : l.origem_credito);
    }
    return [...m.values()].map<Grupo>((g) => ({
      chave: g.chave,
      rotulo: g.rotulo,
      ids: g.ids,
      contas: [...g.set],
      daMemoria: g.mexeu ? null : g.origens.has('conferir') ? 'conferir' : g.origens.has('memoria') ? 'memoria' : null,
    }));
  }, [lancamentos, get, lado, campo]);

  const semConta = useMemo(() => grupos.filter((g) => g.contas.includes('')), [grupos]);
  const mostrados = filtro === 'sem_conta' ? semConta : grupos;
  const pag = usePaginacao(mostrados, `personalizada-grupos-${lado}`, filtro);
  const nome = NOME_LADO[lado];

  if (!grupos.length) {
    return (
      <div className="card">
        <Vazio titulo="Nenhum lançamento ativo" texto="Todos os lançamentos desta importação estão inativados." />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label={`Filtrar descrições de ${nome}`}
          value={filtro}
          onChange={setFiltro}
          options={[
            { value: 'todas', label: 'Todas as descrições', count: grupos.length },
            { value: 'sem_conta', label: 'Sem conta', count: semConta.length },
          ]}
        />
        <p className="text-xs text-slate-500">
          A conta de {nome} que você digitar vale pra todos os lançamentos da descrição.
        </p>
      </div>

      <Paginacao
        pagina={pag.pagina}
        paginas={pag.paginas}
        porPagina={pag.porPagina}
        total={pag.total}
        onPagina={pag.setPagina}
        onPorPagina={pag.setPorPagina}
        rotulo="descrições"
      />

      <TabelaRolavel>
        <table className="w-full text-sm">
          <thead className="text-left text-[10px] uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2">Descrição na planilha</th>
              <th className="px-3 py-2 text-right">Lançamentos</th>
              <th className="px-3 py-2">Conta de {nome}</th>
              <th className="px-3 py-2">Memória</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pag.daPagina.map((g) => {
              const varias = g.contas.length > 1;
              const valor = varias ? '' : (g.contas[0] ?? '');
              const falta = g.contas.includes('');
              return (
                <tr key={g.chave || '(sem descrição)'}>
                  <td className="max-w-[28rem] px-3 py-1.5 text-slate-700">
                    {g.rotulo ? (
                      <span className="block truncate" title={g.rotulo}>
                        {g.rotulo}
                      </span>
                    ) : (
                      <span className="italic text-slate-500">(sem descrição na planilha)</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-right text-xs tabular-nums text-slate-500">{g.ids.length}</td>
                  <td className="px-3 py-1.5">
                    <input
                      className={`input input-mono h-8 w-28 rounded-lg px-2 py-1 text-xs ${
                        falta ? 'border-amber-300 bg-amber-50/40' : ''
                      }`}
                      aria-label={`Conta de ${nome} — ${g.rotulo || 'sem descrição'}`}
                      inputMode="numeric"
                      value={valor}
                      placeholder={varias ? 'várias' : 'conta'}
                      onChange={(e) => onConta(g.ids, e.target.value)}
                    />
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5">
                    {varias ? (
                      <span
                        className="chip chip-amber"
                        title={`Os lançamentos desta descrição estão com contas diferentes: ${g.contas
                          .map((c) => c || 'sem conta')
                          .join(', ')}. Digitar aqui troca todos; pra mexer em um só, use a aba Todos.`}
                      >
                        {g.contas.length} contas
                      </span>
                    ) : g.daMemoria === 'conferir' ? (
                      <span
                        className="chip chip-amber"
                        title="A memória já viu esta descrição com contas diferentes — confira"
                      >
                        conferir
                      </span>
                    ) : g.daMemoria === 'memoria' ? (
                      <span className="chip chip-green" title="Preenchida pela memória (você já usou esta conta pra esta descrição)">
                        memória
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {mostrados.length === 0 && (
          <Vazio titulo="Nenhuma descrição sem conta" texto={`Todas as descrições de ${nome} já têm conta.`} />
        )}
      </TabelaRolavel>

      <Paginacao
        pagina={pag.pagina}
        paginas={pag.paginas}
        porPagina={pag.porPagina}
        total={pag.total}
        onPagina={pag.setPagina}
        onPorPagina={pag.setPorPagina}
        rotulo="descrições"
      />
    </div>
  );
}
