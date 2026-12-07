-- ==========================================================================
-- 0039_desfaz_importacoes_personalizadas.sql — desfaz a 0038
--
-- Em 2026-12-07 o módulo "Importações Personalizadas" (0038, de 2026-11-30)
-- saiu do sistema a pedido do usuário: "não quero nada desse modulo no
-- sistema". O código voltou ao que era antes dele e o arquivo da 0038 saiu do
-- repositório; aqui sai do banco o que ela criou. Tudo com "if exists": num
-- banco montado do zero (que nunca viu a 0038) esta migration não faz nada.
--
-- A 0038 só criou coisas próprias (três tabelas, duas funções, gatilhos,
-- índices e regras de acesso); não mexeu em tabela nenhuma de fora. Gatilhos,
-- índices e regras de acesso saem junto com as tabelas.
--
-- O que tinha de dado em produção na hora de desfazer: nada. As três tabelas
-- estavam vazias (nenhuma planilha importada, nenhum lançamento, nenhuma
-- memória de conta).
-- ==========================================================================

-- 1. as funções (antes das tabelas de que falam)
drop function if exists public.personalizada_salvar(uuid, jsonb);
drop function if exists public.personalizada_aprender(uuid, jsonb);

-- 2. as tabelas: os lançamentos dependem da importação
drop table if exists public.personalizada_lancamentos;
drop table if exists public.personalizada_memorias;
drop table if exists public.personalizadas;

-- 3. o registro da 0038 no controle do runner (o arquivo não existe mais)
delete from public._migrations where name = '0038_importacoes_personalizadas.sql';
