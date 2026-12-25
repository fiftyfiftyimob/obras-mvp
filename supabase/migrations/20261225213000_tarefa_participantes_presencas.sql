-- Participantes de tarefas e presença por data. A função legada é desconhecida e fica NULL até edição.
create table public.tarefa_participantes (
  tarefa_id integer not null references public.tarefas(id) on delete cascade,
  colaborador_id integer not null references public.colaboradores(id),
  funcao text constraint tarefa_participantes_funcao_check
    check (funcao is null or funcao in ('encarregado','oficial','ajudante')),
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  primary key (tarefa_id, colaborador_id)
);
create index tarefa_participantes_colaborador_idx on public.tarefa_participantes(colaborador_id);
insert into public.tarefa_participantes(tarefa_id,colaborador_id,funcao)
select id,colaborador_id,null from public.tarefas where colaborador_id is not null;
do $check$ begin
  if (select count(*) from public.tarefa_participantes) <>
     (select count(*) from public.tarefas where colaborador_id is not null) then
    raise exception 'Falha ao preservar atribuições antigas.';
  end if;
end $check$;

create table public.tarefa_presencas (
  tarefa_id integer not null references public.tarefas(id) on delete cascade,
  colaborador_id integer not null,
  data date not null,
  estado text not null check (estado in ('presente','ausente')),
  registrado_em timestamptz not null default now(),
  registrado_por uuid not null default auth.uid(),
  primary key (tarefa_id,colaborador_id,data),
  foreign key (tarefa_id,colaborador_id)
    references public.tarefa_participantes(tarefa_id,colaborador_id)
);
create index tarefa_presencas_data_idx on public.tarefa_presencas(data);

create or replace function private.pode_editar_tarefa(p_obra integer)
returns boolean language sql stable security definer set search_path = ''
as $role$ select coalesce(private.papel_obra(p_obra) in
  ('administrador','engenheiro','supervisor','estagiario'), false)
  and exists(select 1 from public.obras where id=p_obra and ativo) $role$;

create or replace function private.validar_participante()
returns trigger language plpgsql set search_path = '' as $$
declare v_tarefa public.tarefas; v_pessoa public.colaboradores;
begin
  select * into v_tarefa from public.tarefas where id = new.tarefa_id;
  select * into v_pessoa from public.colaboradores where id = new.colaborador_id;
  if v_tarefa.id is null or v_pessoa.id is null or v_pessoa.obra_id <> v_tarefa.obra_id then
    raise exception 'O participante precisa pertencer à obra da tarefa.';
  end if;
  if v_tarefa.status <> 'nao_iniciada' then
    raise exception 'Uma tarefa iniciada não pode ter sua escala alterada.';
  end if;
  if (tg_op = 'INSERT' or new.ativo is distinct from old.ativo or
      new.colaborador_id is distinct from old.colaborador_id or
      new.funcao is distinct from old.funcao)
      and new.ativo and new.funcao is null then
    raise exception 'Informe a função do participante.';
  end if;
  if new.ativo then
    if exists(select 1 from public.colaborador_periodos cp
      where cp.colaborador_id = new.colaborador_id and cp.obra_id = v_tarefa.obra_id) then
      if not exists(select 1 from public.colaborador_periodos cp
        where cp.colaborador_id = new.colaborador_id and cp.obra_id = v_tarefa.obra_id
          and v_tarefa.data between cp.data_admissao and coalesce(cp.data_desligamento,'infinity'::date)) then
        raise exception 'O participante não estava admitido na data da tarefa.';
      end if;
    elsif v_pessoa.data_admissao is not null and v_pessoa.data_admissao > v_tarefa.data then
      raise exception 'A tarefa é anterior à admissão do participante.';
    end if;
    if v_tarefa.equipe_id is not null and not exists (
      select 1 from public.equipe_colaboradores ec
      where ec.equipe_id = v_tarefa.equipe_id and ec.colaborador_id = new.colaborador_id
        and v_tarefa.data between ec.data_inicio and coalesce(ec.data_fim,'infinity'::date)
    ) then
      raise exception 'O participante não integrava a equipe na data da tarefa.';
    end if;
  end if;
  return new;
end $$;
create trigger validar_participante before insert or update on public.tarefa_participantes
for each row execute function private.validar_participante();

create or replace function private.validar_participantes_apos_tarefa()
returns trigger language plpgsql set search_path = '' as $$
declare v_p integer;
begin
  for v_p in select colaborador_id from public.tarefa_participantes
    where tarefa_id = new.id and ativo loop
    perform private.validar_participante_valores(new.obra_id,new.data,new.equipe_id,v_p);
  end loop;
  return new;
end $$;
create or replace function private.validar_participante_valores(p_obra integer,p_data date,p_equipe integer,p_colaborador integer)
returns void language plpgsql set search_path = '' as $$
declare v_pessoa public.colaboradores;
begin
  select * into v_pessoa from public.colaboradores where id=p_colaborador;
  if v_pessoa.id is null or v_pessoa.obra_id <> p_obra then
    raise exception 'O participante precisa pertencer à obra da tarefa.';
  end if;
  if exists(select 1 from public.colaborador_periodos where obra_id=p_obra and colaborador_id=p_colaborador) then
    if not exists(select 1 from public.colaborador_periodos where obra_id=p_obra and colaborador_id=p_colaborador
      and p_data between data_admissao and coalesce(data_desligamento,'infinity'::date)) then
      raise exception 'O participante não estava admitido na data da tarefa.';
    end if;
  elsif v_pessoa.data_admissao is not null and v_pessoa.data_admissao > p_data then
    raise exception 'A tarefa é anterior à admissão do participante.';
  end if;
  if p_equipe is not null and not exists(select 1 from public.equipe_colaboradores
    where equipe_id=p_equipe and colaborador_id=p_colaborador
      and p_data between data_inicio and coalesce(data_fim,'infinity'::date)) then
    raise exception 'O participante não integrava a equipe na data da tarefa.';
  end if;
end $$;
create constraint trigger validar_participantes_apos_tarefa after update of data,equipe_id,obra_id on public.tarefas
deferrable initially deferred for each row execute function private.validar_participantes_apos_tarefa();

create or replace function private.validar_presenca()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists(select 1 from public.tarefa_participantes
    where tarefa_id=new.tarefa_id and colaborador_id=new.colaborador_id and ativo) then
    raise exception 'A presença exige um participante ativo.';
  end if;
  new.registrado_em := now();
  new.registrado_por := auth.uid();
  return new;
end $$;
create trigger validar_presenca before insert or update on public.tarefa_presencas
for each row execute function private.validar_presenca();

create or replace function private.validar_escala_tarefa()
returns trigger language plpgsql set search_path = '' as $$
declare v_id integer;
begin
  v_id := case when tg_table_name='tarefas' then new.id when tg_op='DELETE' then old.tarefa_id else new.tarefa_id end;
  if exists(select 1 from public.tarefas t where t.id=v_id and t.equipe_id is null
    and not exists(select 1 from public.tarefa_participantes p where p.tarefa_id=v_id and p.ativo)) then
    raise exception 'Selecione uma equipe ou ao menos um participante.';
  end if;
  return null;
end $$;
create constraint trigger validar_escala_tarefa after insert or update on public.tarefas
deferrable initially deferred for each row execute function private.validar_escala_tarefa();
create constraint trigger validar_escala_participante after insert or update or delete on public.tarefa_participantes
deferrable initially deferred for each row execute function private.validar_escala_tarefa();

create or replace function private.validar_registro()
returns trigger language plpgsql set search_path = '' as $$
declare j jsonb := to_jsonb(new); antigo jsonb; obra integer; ref integer; campo text; v record;
begin
  if tg_op='UPDATE' then
    antigo := to_jsonb(old);
    foreach campo in array array['obra_id','dono_id','autor_id','rdo_id','equipe_id','colaborador_id'] loop
      if campo in ('equipe_id','colaborador_id') and tg_table_name <> 'equipe_colaboradores' then continue; end if;
      if j ? campo and j->campo is distinct from antigo->campo then raise exception 'Não é permitido transferir este registro.'; end if;
    end loop;
  end if;
  if tg_op='INSERT' and j ? 'autor_id' and (j->>'autor_id')::uuid is distinct from auth.uid() then raise exception 'Autor inválido.'; end if;
  if j ? 'criado_por_id' and j->>'criado_por_id' is not null and auth.uid() is not null then raise exception 'Use a conta atual para registrar autoria.'; end if;
  if tg_op='UPDATE' and tg_table_name='tarefas' and antigo->>'status'<>'nao_iniciada'
    and (j - array['status','atualizado_em']) is distinct from (antigo - array['status','atualizado_em'])
    and not ((j - array['status','atualizado_em','unidade']) is not distinct from (antigo - array['status','atualizado_em','unidade'])
      and antigo->>'unidade' is distinct from 'm²' and j->>'unidade'='m²'
      and private.unidade_canonica(antigo->>'unidade')='m²')
    then raise exception 'Uma tarefa iniciada só pode receber registros de execução.'; end if;
  if tg_table_name='servicos' and tg_op='UPDATE' and j->>'unidade' is distinct from antigo->>'unidade'
    and not (antigo->>'unidade' is distinct from 'm²' and j->>'unidade'='m²'
      and private.unidade_canonica(antigo->>'unidade')='m²'
      and not exists(select 1 from public.tarefas t where t.servico_id=new.id and private.unidade_canonica(t.unidade) is distinct from 'm²')
      and not exists(select 1 from public.compromissos_semanais c where c.servico_id=new.id and private.unidade_canonica(c.unidade) is distinct from 'm²')
      and not exists(select 1 from public.rdos_itens i where i.servico_id=new.id and private.unidade_canonica(i.unidade) is distinct from 'm²'))
    then raise exception 'A unidade de um serviço já utilizado não pode ser alterada; normalize somente registros legados para m².'; end if;
  if j ? 'atualizado_em' then new := jsonb_populate_record(new,jsonb_build_object('atualizado_em',now())); end if;
  obra := (j->>'obra_id')::integer;
  if tg_table_name='rdos_itens' then select obra_id into obra from public.rdos where id=(j->>'rdo_id')::integer; end if;
  if tg_table_name in ('equipes','colaboradores') and obra is null then raise exception 'Selecione uma obra.'; end if;
  if obra is not null and tg_op='INSERT' and not exists(select 1 from public.obras where id=obra and ativo) then raise exception 'Restaure a obra antes de adicionar registros.'; end if;
  if tg_table_name='tarefas' and tg_op='INSERT' and j->>'status'<>'nao_iniciada' then raise exception 'A tarefa deve começar como não iniciada.'; end if;
  for v in select * from (values ('frente_id','frentes'),('equipe_id','equipes'),('equipe_principal_id','equipes'),('colaborador_id','colaboradores'),('compromisso_semanal_id','compromissos_semanais')) x(c,t) loop
    if j->>v.c is not null and obra is not null then
      execute format('select obra_id from public.%I where id=$1',v.t) into ref using (j->>v.c)::integer;
      if ref is distinct from obra then raise exception 'Os vínculos devem pertencer à mesma obra.'; end if;
    end if;
  end loop;
  if j->>'servico_id' is not null
    and (tg_op='INSERT' or tg_table_name<>'tarefas' or (j->>'servico_id') is distinct from (antigo->>'servico_id') or (j->>'unidade') is distinct from (antigo->>'unidade'))
    and not exists(select 1 from public.servicos s where s.id=(j->>'servico_id')::integer
      and (s.dono_id is null or s.dono_id=auth.uid())
      and (s.unidade=j->>'unidade' or (tg_op='UPDATE' and antigo->>'unidade' is distinct from 'm²' and j->>'unidade'='m²'
        and private.unidade_canonica(antigo->>'unidade')='m²' and private.unidade_canonica(s.unidade)='m²')))
    then raise exception 'Serviço ou unidade inválidos.'; end if;
  if tg_table_name='tarefas' and j->>'compromisso_semanal_id' is not null
    and not exists(select 1 from public.compromissos_semanais c where c.id=(j->>'compromisso_semanal_id')::integer
      and c.servico_id=(j->>'servico_id')::integer and c.frente_id=(j->>'frente_id')::integer
      and c.equipe_id=(j->>'equipe_id')::integer and (j->>'data')::date between c.semana_inicio and c.semana_fim)
    then raise exception 'A tarefa deve respeitar serviço, frente, equipe e período do compromisso.'; end if;
  return new;
end $$;

drop trigger validar_alocacao_tarefa_insert on public.tarefas;
drop trigger validar_alocacao_tarefa_update on public.tarefas;
drop function private.validar_alocacao_tarefa();

-- A coluna antiga é eliminada somente após a cópia e a troca das dependências.
create or replace function private.tarefa_atribuida(p_canal bigint,p_tarefa integer)
returns boolean language sql stable set search_path = '' as $$
  select exists(select 1 from public.canais_operario c join public.tarefas t
    on t.id=p_tarefa and t.obra_id=c.obra_id
    where c.id=p_canal and c.status='ativo' and c.tipo='whatsapp'
      and (exists(select 1 from public.tarefa_participantes p
        where p.tarefa_id=t.id and p.colaborador_id=c.colaborador_id and p.ativo)
      or exists(select 1 from public.equipe_colaboradores ec
        where ec.equipe_id=t.equipe_id and ec.colaborador_id=c.colaborador_id and ec.ativo
          and t.data between ec.data_inicio and coalesce(ec.data_fim,'infinity'::date)))) $$;

create or replace function private.enfileirar_tarefa_whatsapp()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.whatsapp_outbox(canal_id,telefone_e164,corpo,metadados)
  select distinct on (c.telefone_e164) c.id,c.telefone_e164,
    format('Nova tarefa #%s\nData: %s%s\nServico: %s\nFrente: %s\nMeta: %s %s\n\nResponda *MENU* para ver os comandos.',
      new.id,to_char(new.data,'DD/MM/YYYY'),case when new.turno is null then '' else ' · '||new.turno end,
      sv.nome,f.nome,new.quantidade_meta,new.unidade),
    jsonb_build_object('tarefa_id',new.id,'evento','nova_tarefa')
  from public.canais_operario c join public.servicos sv on sv.id=new.servico_id
    join public.frentes f on f.id=new.frente_id
  where c.obra_id=new.obra_id and c.tipo='whatsapp' and c.status='ativo'
    and (exists(select 1 from public.tarefa_participantes p where p.tarefa_id=new.id and p.colaborador_id=c.colaborador_id and p.ativo)
      or exists(select 1 from public.equipe_colaboradores ec where ec.equipe_id=new.equipe_id
        and ec.colaborador_id=c.colaborador_id and ec.ativo and new.data between ec.data_inicio and coalesce(ec.data_fim,'infinity'::date)))
  order by c.telefone_e164,c.id;
  return new;
end $$;

create or replace function private.enviar_tarefa_whatsapp(p_tarefa integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare t public.tarefas; v_total integer;
begin
  select ta.* into t from public.tarefas ta join public.obras o on o.id=ta.obra_id
    where ta.id=p_tarefa and o.dono_id=auth.uid() and o.ativo;
  if not found then raise exception 'Tarefa nao encontrada.'; end if;
  with destinatarios as (
    select distinct on (c.telefone_e164) c.id canal_id,c.telefone_e164
    from public.canais_operario c
    where c.obra_id=t.obra_id and c.tipo='whatsapp' and c.status='ativo'
      and (exists(select 1 from public.tarefa_participantes p where p.tarefa_id=t.id and p.colaborador_id=c.colaborador_id and p.ativo)
        or exists(select 1 from public.equipe_colaboradores ec where ec.equipe_id=t.equipe_id
          and ec.colaborador_id=c.colaborador_id and ec.ativo and t.data between ec.data_inicio and coalesce(ec.data_fim,'infinity'::date)))
    order by c.telefone_e164,c.id
  ), inseridos as (
    insert into public.whatsapp_outbox(canal_id,telefone_e164,corpo,metadados)
    select d.canal_id,d.telefone_e164,
      format('Nova tarefa #%s\nData: %s\nServico: %s\nFrente: %s\nMeta: %s %s\n\nResponda *1* para abrir suas tarefas.',
        t.id,to_char(t.data,'DD/MM/YYYY'),s.nome,f.nome,t.quantidade_meta,t.unidade),
      jsonb_build_object('tarefa_id',t.id,'tipo','atribuicao')
    from destinatarios d join public.servicos s on s.id=t.servico_id join public.frentes f on f.id=t.frente_id
    returning 1
  ) select count(*)::integer into v_total from inseridos;
  if v_total=0 then raise exception 'Nenhum operario desta tarefa esta ativo no WhatsApp.'; end if;
  return v_total;
end $$;

alter table public.tarefas drop column colaborador_id;

alter table public.tarefa_participantes enable row level security;
alter table public.tarefa_presencas enable row level security;
revoke all on public.tarefa_participantes,public.tarefa_presencas from public,anon;
grant select,insert,update,delete on public.tarefa_participantes,public.tarefa_presencas to authenticated;
create policy participantes_select on public.tarefa_participantes for select to authenticated using
  (exists(select 1 from public.tarefas t where t.id=tarefa_id and private.possui_obra(t.obra_id)));
create policy participantes_insert on public.tarefa_participantes for insert to authenticated with check
  (exists(select 1 from public.tarefas t where t.id=tarefa_id and private.pode_editar_tarefa(t.obra_id) and t.status='nao_iniciada'));
create policy participantes_update on public.tarefa_participantes for update to authenticated using
  (exists(select 1 from public.tarefas t where t.id=tarefa_id and private.pode_editar_tarefa(t.obra_id) and t.status='nao_iniciada'))
  with check (exists(select 1 from public.tarefas t where t.id=tarefa_id and private.pode_editar_tarefa(t.obra_id) and t.status='nao_iniciada'));
create policy participantes_delete on public.tarefa_participantes for delete to authenticated using
  (exists(select 1 from public.tarefas t where t.id=tarefa_id and private.pode_editar_tarefa(t.obra_id) and t.status='nao_iniciada'));
create policy presencas_select on public.tarefa_presencas for select to authenticated using
  (exists(select 1 from public.tarefas t where t.id=tarefa_id and private.possui_obra(t.obra_id)));
create policy presencas_insert on public.tarefa_presencas for insert to authenticated with check
  (exists(select 1 from public.tarefas t where t.id=tarefa_id and private.pode_editar_tarefa(t.obra_id)));
create policy presencas_update on public.tarefa_presencas for update to authenticated using
  (exists(select 1 from public.tarefas t where t.id=tarefa_id and private.pode_editar_tarefa(t.obra_id)))
  with check (exists(select 1 from public.tarefas t where t.id=tarefa_id and private.pode_editar_tarefa(t.obra_id)));
create policy presencas_delete on public.tarefa_presencas for delete to authenticated using
  (exists(select 1 from public.tarefas t where t.id=tarefa_id and private.pode_editar_tarefa(t.obra_id)));

-- A RPC executa tarefa e escala na mesma transação da chamada PostgREST.
create or replace function public.salvar_tarefa_com_participantes(
  p_obra_id integer,p_tarefa_id integer,p_dados jsonb,p_participantes jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_id integer; v_p jsonb; v_colaborador integer; v_funcao text; v_ids integer[] := '{}'; v_status text;
begin
  if not private.pode_editar_tarefa(p_obra_id) then raise exception 'Acesso negado.'; end if;
  if jsonb_typeof(p_participantes) <> 'array' or jsonb_typeof(p_dados) <> 'object' then
    raise exception 'Dados de tarefa ou participantes inválidos.';
  end if;
  for v_p in select value from jsonb_array_elements(p_participantes) loop
    v_colaborador := (v_p->>'colaborador_id')::integer;
    v_funcao := v_p->>'funcao';
    if v_colaborador is null or v_funcao is null or v_funcao not in ('encarregado','oficial','ajudante') then
      raise exception 'Informe colaborador e função válidos.';
    end if;
    if v_colaborador = any(v_ids) then raise exception 'Colaborador duplicado na tarefa.'; end if;
    v_ids := array_append(v_ids,v_colaborador);
  end loop;
  if p_tarefa_id is null then
    insert into public.tarefas(obra_id,data,turno,compromisso_semanal_id,servico_id,frente_id,equipe_id,
      quantidade_meta,unidade,horas_previstas,observacao)
    values (p_obra_id,(p_dados->>'data')::date,nullif(p_dados->>'turno',''),
      (p_dados->>'compromisso_semanal_id')::integer,(p_dados->>'servico_id')::integer,
      (p_dados->>'frente_id')::integer,(p_dados->>'equipe_id')::integer,
      (p_dados->>'quantidade_meta')::numeric,p_dados->>'unidade',
      (p_dados->>'horas_previstas')::numeric,nullif(p_dados->>'observacao',''))
    returning id into v_id;
  else
    select status into v_status from public.tarefas where id=p_tarefa_id and obra_id=p_obra_id for update;
    if not found then raise exception 'Tarefa não encontrada nesta obra.'; end if;
    if v_status <> 'nao_iniciada' then raise exception 'Uma tarefa iniciada não pode ter sua escala alterada.'; end if;
    update public.tarefas set data=(p_dados->>'data')::date,turno=nullif(p_dados->>'turno',''),
      compromisso_semanal_id=(p_dados->>'compromisso_semanal_id')::integer,
      servico_id=(p_dados->>'servico_id')::integer,frente_id=(p_dados->>'frente_id')::integer,
      equipe_id=(p_dados->>'equipe_id')::integer,quantidade_meta=(p_dados->>'quantidade_meta')::numeric,
      unidade=p_dados->>'unidade',horas_previstas=(p_dados->>'horas_previstas')::numeric,
      observacao=nullif(p_dados->>'observacao','')
    where id=p_tarefa_id returning id into v_id;
  end if;
  update public.tarefa_participantes set ativo=false
    where tarefa_id=v_id and not (colaborador_id=any(v_ids)) and ativo;
  for v_p in select value from jsonb_array_elements(p_participantes) loop
    insert into public.tarefa_participantes(tarefa_id,colaborador_id,funcao,ativo)
    values(v_id,(v_p->>'colaborador_id')::integer,v_p->>'funcao',true)
    on conflict(tarefa_id,colaborador_id) do update set funcao=excluded.funcao,ativo=true;
  end loop;
  return v_id;
end $$;
revoke all on function public.salvar_tarefa_com_participantes(integer,integer,jsonb,jsonb) from public,anon;
grant execute on function public.salvar_tarefa_com_participantes(integer,integer,jsonb,jsonb) to authenticated;

create or replace function public.duplicar_tarefa_com_participantes(p_origem integer,p_datas date[])
returns integer language plpgsql security definer set search_path = '' as $$
declare v_tarefa public.tarefas; v_data date; v_id integer; v_total integer:=0; v_p record;
begin
  select * into v_tarefa from public.tarefas where id=p_origem;
  if not found or not private.pode_editar_tarefa(v_tarefa.obra_id) then raise exception 'Tarefa indisponível.'; end if;
  if exists(select 1 from public.tarefa_participantes where tarefa_id=p_origem and ativo and funcao is null) then
    raise exception 'Defina a função dos participantes antes de duplicar.';
  end if;
  if array_length(p_datas,1) is null or array_length(p_datas,1)>5
    or exists(select 1 from unnest(p_datas) d where d is null)
    or (select count(distinct d) from unnest(p_datas) d) <> array_length(p_datas,1) then
    raise exception 'Informe de 1 a 5 datas diferentes.';
  end if;
  foreach v_data in array p_datas loop
    if exists(select 1 from public.tarefas t where t.obra_id=v_tarefa.obra_id and t.data=v_data
      and t.servico_id=v_tarefa.servico_id and t.frente_id=v_tarefa.frente_id
      and t.equipe_id is not distinct from v_tarefa.equipe_id and t.turno is not distinct from v_tarefa.turno
      and (select array_agg(colaborador_id order by colaborador_id) from public.tarefa_participantes
        where tarefa_id=t.id and ativo) is not distinct from
        (select array_agg(colaborador_id order by colaborador_id) from public.tarefa_participantes
        where tarefa_id=p_origem and ativo)) then
      raise exception 'Já existe uma tarefa igual em %.',v_data;
    end if;
    insert into public.tarefas(obra_id,data,turno,servico_id,frente_id,equipe_id,
      quantidade_meta,unidade,horas_previstas,observacao)
    values(v_tarefa.obra_id,v_data,v_tarefa.turno,v_tarefa.servico_id,v_tarefa.frente_id,v_tarefa.equipe_id,
      v_tarefa.quantidade_meta,v_tarefa.unidade,v_tarefa.horas_previstas,v_tarefa.observacao)
    returning id into v_id;
    for v_p in select colaborador_id,funcao from public.tarefa_participantes
      where tarefa_id=p_origem and ativo loop
      insert into public.tarefa_participantes(tarefa_id,colaborador_id,funcao)
      values(v_id,v_p.colaborador_id,v_p.funcao);
    end loop;
    v_total:=v_total+1;
  end loop;
  return v_total;
end $$;
revoke all on function public.duplicar_tarefa_com_participantes(integer,date[]) from public,anon;
grant execute on function public.duplicar_tarefa_com_participantes(integer,date[]) to authenticated;
