import { supabase } from "./supabase";
import type { Row, Field } from "../components/editor";
export const labels: Record<string, string> = {
  pendente: "Pendente",
  ativo: "Ativo",
  inativo: "Inativo",
  bloqueado: "Bloqueado",
  nao_iniciada: "Não iniciada",
  em_execucao: "Em execução",
  pausada: "Pausada",
  bloqueada: "Bloqueada",
  aguardando_validacao: "Aguardando validação",
  concluida: "Concluída",
  inicio: "Início",
  pausa: "Pausa",
  retomada: "Retomada",
  conclusao: "Conclusão",
  impedimento: "Impedimento",
  producao: "Produção",
  solicitacao_conclusao: "Conclusão solicitada",
  falta_material: "Falta de material",
  falta_ferramenta: "Falta de ferramenta",
  frente_ocupada: "Frente ocupada",
  projeto_pendente: "Projeto pendente",
  chuva: "Chuva",
  espera_equipe: "Espera de equipe",
  seguranca: "Segurança",
  outro: "Outro",
};
export type Data = Record<string, Row[]>;
const FRONT_PRESETS = [
  "Térreo",
  "1º andar",
  "2º andar",
  "3º andar",
  "Cobertura",
  "Fachada",
  "Área externa",
  "Garagem",
  "Hall e circulação",
];
const TEAM_PRESETS = [
  "Equipe de alvenaria",
  "Equipe de estrutura",
  "Equipe de pintura",
  "Equipe elétrica",
  "Equipe hidráulica",
  "Equipe de acabamento",
  "Equipe de limpeza",
];
const ROLE_PRESETS = [
  "Mestre de obras",
  "Encarregado",
  "Pedreiro",
  "Servente",
  "Pintor",
  "Eletricista",
  "Encanador",
  "Carpinteiro",
  "Armador",
  "Gesseiro",
  "Azulejista",
  "Operador de máquinas",
  "Técnico de segurança",
];
export const names: Record<string, string> = {
  frentes: "Frentes de serviço",
  colaboradores: "Colaboradores",
  equipes: "Equipes",
  servicos: "Serviços",
  compromissos_semanais: "Planejamento semanal",
  tarefas: "Frentes e tarefas do dia",
  rdos: "Diário de obra",
  equipe_colaboradores: "Composição das equipes",
  transferencia_equipe: "Transferência de equipe",
  demissao_colaborador: "Desligamento",
  readmissao_colaborador: "Readmissão",
  rdos_itens: "Itens do diário",
};
export function options(data: Data, table: string) {
  return (data[table] || [])
    .filter((r) => r.ativo !== false)
    .map((r) => ({
      value: r.id,
      label:
        r.nome ||
        `${r.semana_inicio} · ${lookup(data, "servicos", r.servico_id)} · ${lookup(data, "frentes", r.frente_id)}`,
    }));
}
/** Exibe unidades legadas no formato canônico sem alterar os dados já salvos. */
export function formatUnit(value: unknown) {
  const unit = String(value ?? "").trim();
  if (/^m\s*2$/i.test(unit) || /^m²$/i.test(unit)) return "m²";
  if (/^m\s*3$/i.test(unit) || /^m³$/i.test(unit)) return "m³";
  return unit;
}
export function lookup(data: Data, t: string, id: number | null) {
  return data[t]?.find((r) => r.id === id)?.nome || "—";
}
export function employmentStatus(data: Data, collaboratorId: number, asOf: string) {
  const periods = (data.colaborador_periodos || []).filter((period) => period.colaborador_id === collaboratorId);
  if (!periods.length) return data.colaboradores?.find((person) => person.id === collaboratorId)?.ativo ? "Ativo" : "Desligado";
  if (periods.some((period) => period.data_admissao <= asOf && (!period.data_desligamento || period.data_desligamento >= asOf))) return "Ativo";
  if (periods.some((period) => period.data_admissao > asOf && (!period.data_desligamento || period.data_desligamento >= period.data_admissao))) return "Programado";
  return "Desligado";
}
export function isEmployedOn(data: Data, collaboratorId: number, asOf: string) {
  return employmentStatus(data, collaboratorId, asOf) === "Ativo";
}
export function date(value: string) {
  return value
    ? new Date(value.slice(0, 10) + "T12:00:00").toLocaleDateString("pt-BR")
    : "—";
}

const SIMULATION_MARKER = "SIMULACAO ANUAL 2026-2027";

export function isSimulationTask(task: Row) {
  return String(task.observacao || "").startsWith(SIMULATION_MARKER);
}

export function isSimulationRdo(data: Data, rdo: Row) {
  if (String(rdo.observacao_geral || "").includes(SIMULATION_MARKER)) return true;
  const simulationTaskIds = new Set(
    (data.tarefas || []).filter(isSimulationTask).map((task) => Number(task.id)),
  );
  return (data.rdos_itens || []).some(
    (item) =>
      Number(item.rdo_id) === Number(rdo.id) &&
      item.tarefa_id != null &&
      simulationTaskIds.has(Number(item.tarefa_id)),
  );
}

export function isSimulationCollaborator(data: Data, collaboratorId: number) {
  return (data.colaborador_periodos || []).some(
    (period) =>
      Number(period.colaborador_id) === Number(collaboratorId) &&
      period.origem === "simulacao",
  );
}
export function fieldsFor(table: string, data: Data): Field[] {
  const choices = (values: string[]) =>
    Array.from(new Set(values.filter(Boolean))).map((value) => ({
      value,
      label: value,
    }));
  const text = (name: string, label: string, required = false): Field => ({
    name,
    label,
    required,
  });
  const rel = (
    name: string,
    label: string,
    t: string,
    required = false,
    quickCreate = false,
  ): Field => ({
    name,
    label,
    options: options(data, t),
    required,
    quickCreate: quickCreate
      ? {
          table: t as "frentes" | "equipes" | "servicos",
          label: `Nome de ${label.toLowerCase()}`,
          placeholder:
            t === "frentes"
              ? "Ex.: 4º andar"
              : t === "equipes"
                ? "Ex.: Equipe de fachada"
                : "Ex.: Instalação de esquadrias",
          withUnit: t === "servicos",
        }
      : undefined,
  });
  const qty: Field = {
    name: "quantidade_meta",
    label: "Quantidade meta",
    type: "number",
    min: "0.01",
    step: "any",
    required: true,
  };
  const obs: Field = {
    name: "observacao",
    label: "Observação",
    type: "textarea",
  };
  switch (table) {
    case "frentes":
      return [
        {
          name: "nome",
          label: "Nome da frente",
          required: true,
          options: choices(FRONT_PRESETS),
          allowCustom: true,
        },
        {
          name: "nivel",
          label: "Ordem / nível",
          type: "number",
          min: "0",
          required: true,
        },
        { name: "descricao", label: "Descrição", type: "textarea" },
      ];
    case "colaboradores":
      return [
        text("nome", "Nome completo", true),
        {
          name: "funcao",
          label: "Função",
          required: true,
          options: choices([
            ...ROLE_PRESETS,
            ...(data.colaboradores || []).map((row) => row.funcao),
          ]),
          allowCustom: true,
        },
        {
          name: "telefone",
          label: "Telefone do WhatsApp (com DDD)",
          type: "tel",
          required: true,
        },
        text("cpf", "CPF (opcional)"),
        { name: "data_admissao", label: "Data de admissão", type: "date", required: true },
        rel("equipe_principal_id", "Equipe principal", "equipes"),
      ];
    case "equipes":
      return [
        {
          name: "nome",
          label: "Nome da equipe",
          required: true,
          options: choices(TEAM_PRESETS),
          allowCustom: true,
        },
        { name: "descricao", label: "Descrição", type: "textarea" },
      ];
    case "equipe_colaboradores":
      return [
        rel("equipe_id", "Equipe", "equipes", true),
        rel("colaborador_id", "Colaborador", "colaboradores", true),
        { name: "data_inicio", label: "Início", type: "date", required: true },
      ];
    case "transferencia_equipe":
      return [rel("equipe_destino_id", "Equipe de destino", "equipes", true)];
    case "demissao_colaborador":
      return [
        { name: "data_desligamento", label: "Data de desligamento", type: "date", required: true },
        { name: "motivo_desligamento", label: "Motivo (opcional)", type: "textarea" },
      ];
    case "readmissao_colaborador":
      return [
        { name: "data_admissao", label: "Data de admissão", type: "date", required: true },
        rel("equipe_id", "Equipe de retorno (opcional)", "equipes"),
      ];
    case "servicos":
      return [
        text("nome", "Nome do serviço", true),
        {
          name: "unidade",
          label: "Unidade",
          required: true,
          options: ["m²", "m³", "m", "un", "kg", "h", "%"].map((x) => ({
            value: x,
            label: x,
          })),
        },
        {
          name: "produtividade_referencia",
          label: "Produtividade de referência (unidade/hora)",
          type: "number",
          min: "0",
          step: "any",
        },
        { name: "descricao", label: "Descrição", type: "textarea" },
      ];
    case "compromissos_semanais":
      return [
        {
          name: "semana_inicio",
          label: "Início da semana",
          type: "date",
          required: true,
        },
        {
          name: "semana_fim",
          label: "Fim da semana",
          type: "date",
          required: true,
        },
        rel("servico_id", "Serviço", "servicos", true, true),
        rel("frente_id", "Frente", "frentes", true, true),
        rel("equipe_id", "Equipe", "equipes", true, true),
        qty,
        text("dias_previstos", "Dias previstos"),
        obs,
      ];
    case "tarefas":
      return [
        { name: "data", label: "Data", type: "date", required: true },
        text("turno", "Turno"),
        rel(
          "compromisso_semanal_id",
          "Compromisso semanal (opcional)",
          "compromissos_semanais",
        ),
        rel("servico_id", "Serviço", "servicos", true, true),
        rel("frente_id", "Frente", "frentes", true, true),
        rel("equipe_id", "Equipe", "equipes", false, true),
        qty,
        {
          name: "horas_previstas",
          label: "Horas previstas",
          type: "number",
          min: "0",
          step: "0.25",
        },
        obs,
      ];
    case "rdos":
      return [
        { name: "data", label: "Data do diário", type: "date", required: true },
        {
          name: "clima",
          label: "Clima",
          options: ["Ensolarado", "Nublado", "Chuvoso", "Instável"].map(
            (x) => ({ value: x, label: x }),
          ),
        },
        {
          name: "observacao_geral",
          label: "Observação geral",
          type: "textarea",
        },
      ];
    case "rdos_itens":
      return [
        rel("frente_id", "Frente", "frentes", true, true),
        rel("servico_id", "Serviço", "servicos", true, true),
        rel("equipe_id", "Equipe", "equipes", false, true),
        {
          name: "quantidade_realizada",
          label: "Quantidade executada",
          type: "number",
          min: "0",
          step: "any",
          required: true,
        },
        obs,
      ];
    default:
      return [];
  }
}
export async function allRows(query: () => any): Promise<Row[]> {
  let rows: Row[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await query().range(offset, offset + 499);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 500) return rows;
  }
}
export async function loadData(obra: number): Promise<Data> {
  const tables = [
    "frentes",
    "colaboradores",
    "equipes",
    "compromissos_semanais",
    "tarefas",
    "rdos",
  ];
  const entries = await Promise.all(
    tables.map(async (t) => [
      t,
      await allRows(() =>
        supabase.from(t).select("*").eq("obra_id", obra).order("id"),
      ),
    ]),
  );
  const data = Object.fromEntries(entries) as Data;
  const extra = await Promise.all([
    allRows(() =>
      supabase.from("servicos").select("*").order("nome").order("id"),
    ),
    allRows(() =>
      supabase
        .from("equipe_colaboradores")
        .select("*,equipes!inner(obra_id)")
        .eq("equipes.obra_id", obra)
        .order("id"),
    ),
    allRows(() =>
      supabase
        .from("colaborador_periodos")
        .select("*")
        .eq("obra_id", obra)
        .order("data_admissao")
        .order("id"),
    ),
    allRows(() =>
      supabase
        .from("evolucoes_tarefa")
        .select("*,tarefas!inner(obra_id)")
        .eq("tarefas.obra_id", obra)
        .order("timestamp")
        .order("id"),
    ),
    allRows(() =>
      supabase
        .from("rdos_itens")
        .select("*,rdos!inner(obra_id)")
        .eq("rdos.obra_id", obra)
        .order("id"),
    ),
    allRows(() =>
      supabase.from("tarefa_participantes").select("*,tarefas!inner(obra_id)").eq("tarefas.obra_id", obra).order("tarefa_id").order("colaborador_id"),
    ),
    allRows(() =>
      supabase.from("tarefa_presencas").select("*,tarefas!inner(obra_id)").eq("tarefas.obra_id", obra).order("data"),
    ),
    allRows(() =>
      supabase
        .from("evidencias_tarefa")
        .select("*,tarefas!inner(obra_id)")
        .eq("tarefas.obra_id", obra)
        .order("criado_em")
        .order("id"),
    ),
  ]);
  [
    "servicos",
    "equipe_colaboradores",
    "colaborador_periodos",
    "evolucoes_tarefa",
    "rdos_itens",
    "tarefa_participantes",
    "tarefa_presencas",
    "evidencias_tarefa",
  ].forEach((t, i) => (data[t] = extra[i]));
  data.evidencias_tarefa = await Promise.all(
    data.evidencias_tarefa.map(async (e) => {
      const { data: signed } = await supabase.storage
        .from("evidencias-tarefa")
        .createSignedUrl(e.storage_path, 3600);
      return { ...e, url: signed?.signedUrl || null };
    }),
  );
  return data;
}
export function progress(data: Data, task: Row) {
  return (data.evolucoes_tarefa || [])
    .filter((e) => e.tarefa_id === task.id)
    .reduce((n, e) => n + Number(e.quantidade_realizada || 0), 0);
}

export function hours(data: Data, task: Row) {
  let start: number | null = null;
  let ms = 0;
  for (const e of data.evolucoes_tarefa.filter(
    (e) => e.tarefa_id === task.id,
  )) {
    const at = Date.parse(
      e.timestamp.endsWith("Z") || /[+-]\d\d:\d\d$/.test(e.timestamp)
        ? e.timestamp
        : e.timestamp + "Z",
    );
    if (e.tipo === "inicio" || e.tipo === "retomada") start = at;
    else if (
      start !== null &&
      ["pausa", "conclusao", "impedimento", "solicitacao_conclusao"].includes(
        e.tipo,
      )
    ) {
      ms += at - start;
      start = null;
    }
  }
  if (start !== null) ms += Date.now() - start;
  return Math.max(0, ms / 3600000);
}
