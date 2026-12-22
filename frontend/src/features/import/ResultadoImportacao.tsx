import { useNavigate } from 'react-router-dom';
import type { ImportResult } from '@/features/statements/api';
import { StatementSummary } from '@/features/statements/StatementSummary';
import { TransactionsTable } from '@/features/statements/TransactionsTable';
import { IconSetaDireita, IconSetaEsquerda } from '@/components/icons';
import { Etapas, PageHeader } from '@/components/ui';
import { ETAPAS_IMPORTACAO } from '@/lib/etapas';

/** Tela depois de ler o arquivo: resumo, avisos e lançamentos → Revisão (sem saldo: saiu do sistema em 2026-12-11). */
export function ResultadoImportacao({
  titulo,
  result,
  onNova,
  etapas = ETAPAS_IMPORTACAO,
}: {
  titulo: string;
  /** etapas do fluxo (extrato ou planilha Excel) */
  etapas?: string[];
  result: ImportResult;
  onNova: () => void;
}) {
  const navigate = useNavigate();
  const porMemoria = result.transactions.filter(
    (t) => ['memoria', 'conferir', 'historico', 'transferencia'].includes(t.origem_preenchimento),
  ).length;

  return (
    <section className="space-y-6">
      <PageHeader
        titulo={titulo}
        descricao="Confira os lançamentos lidos. As contas contábeis você define na próxima etapa."
        acoes={
          <>
            <button className="btn-ghost" onClick={onNova}>
              <IconSetaEsquerda className="h-4 w-4" />
              Nova importação
            </button>
            <button className="btn-primary" onClick={() => navigate(`/revisao/${result.statement.id}`)}>
              Ir para revisão
              <IconSetaDireita className="h-4 w-4" />
            </button>
          </>
        }
      >
        <Etapas etapas={etapas} atual={1} />
      </PageHeader>

      <StatementSummary statement={result.statement} />

      {(porMemoria > 0 || result.warnings.length > 0) && (
        <div className="space-y-3">
          {porMemoria > 0 && (
            <p className="alert alert-success">
              {porMemoria} lançamento{porMemoria > 1 ? 's já vieram' : ' já veio'} preenchido
              {porMemoria > 1 ? 's' : ''} pela memória do cliente.
            </p>
          )}
          {result.warnings.length > 0 && (
            <div className="alert alert-warn">
              <p className="font-semibold">Avisos do leitor:</p>
              <ul className="ml-4 list-disc">
                {result.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <TransactionsTable transactions={result.transactions} readOnly />
    </section>
  );
}
