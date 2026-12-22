-- ==========================================================================
-- 0047_bancos_na_mesma_importacao.sql — pedido de 2026-12-22:
--   "quando tem mais de um banco, teria como deixar no mesmo arquivo ao invés
--    de gerar um por banco?"
--
-- Planilha com a coluna Banco vira UM extrato, com uma revisão e um arquivo do
-- Domínio (a 1ª versão, 0046, criava um extrato por banco).
--   1. transactions.banco: o banco do lançamento, pelo nome da planilha;
--   2. statements.bancos: [{nome, conta}] — a conta contábil de cada banco
--      deste extrato. Com ela, statements.banco_conta_contabil só fica
--      preenchida quando todos os bancos usam a mesma conta;
--   3. origem_preenchimento ganha 'transferencia': o sistema achou o outro lado
--      no outro banco da planilha e pôs a conta dele (entreBancos.ts).
-- Só acrescenta: os extratos que já existem ficam como estão.
-- ==========================================================================

alter table public.transactions
  add column if not exists banco text check (banco is null or length(banco) between 1 and 200);
comment on column public.transactions.banco is
  'Banco do lançamento, como está na coluna Banco da planilha (Nova importação Excel). A conta dele está em statements.bancos.';

alter table public.statements
  add column if not exists bancos jsonb check (bancos is null or jsonb_typeof(bancos) = 'array');
comment on column public.statements.bancos is
  'Planilha com a coluna Banco: [{nome, conta}], a conta contábil de cada banco. Nulo = extrato de um banco só (banco_conta_contabil).';

alter table public.transactions drop constraint if exists transactions_origem_preenchimento_check;
alter table public.transactions
  add constraint transactions_origem_preenchimento_check
  check (origem_preenchimento in ('vazio', 'manual', 'regra', 'memoria', 'conferir', 'historico', 'padrao', 'transferencia'));
