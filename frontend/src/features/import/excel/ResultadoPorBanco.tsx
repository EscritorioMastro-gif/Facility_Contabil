import { Link } from 'react-router-dom';
import type { StatementDetail } from '@/features/statements/api';
import { StatementSummary } from '@/features/statements/StatementSummary';
import { IconSetaDireita, IconSetaEsquerda } from '@/components/icons';
import { Etapas, PageHeader } from '@/components/ui';
import { ETAPAS_EXCEL } from '@/lib/etapas';

/** Planilha com mais de um banco importada: um extrato por conta de banco, cada um com a sua revisão. */
export function ResultadoPorBanco({
  extratos,
  avisos,
  onNova,
}: {
  extratos: StatementDetail[];
  avisos: string[];
  onNova: () => void;
}) {
  return (
    <section className="space-y-6">
      <PageHeader
        titulo={`Planilha importada em ${extratos.length} bancos`}
        descricao="Cada banco tem a sua revisão e gera o seu arquivo do Domínio. Todos ficam também no Histórico."
        acoes={
          <button className="btn-ghost" onClick={onNova}>
            <IconSetaEsquerda className="h-4 w-4" />
            Nova importação
          </button>
        }
      >
        <Etapas etapas={ETAPAS_EXCEL} atual={1} />
      </PageHeader>

      <p className="alert alert-warn">
        Transferência entre os bancos do cliente aparece nos dois: na revisão, inative um dos lados e, no outro, use a
        conta contábil do outro banco.
      </p>

      {avisos.length > 0 && (
        <div className="alert alert-warn">
          <p className="font-semibold">Avisos do leitor:</p>
          <ul className="ml-4 list-disc">
            {avisos.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {extratos.map(({ statement }) => (
        <div key={statement.id} className="space-y-2">
          <StatementSummary statement={statement} />
          <div className="flex justify-end">
            <Link to={`/revisao/${statement.id}`} className="btn-primary">
              Ir para revisão
              <IconSetaDireita className="h-4 w-4" />
            </Link>
          </div>
        </div>
      ))}
    </section>
  );
}
