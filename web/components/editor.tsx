"use client";
import { FormEvent, useEffect, useState } from "react";
import { mensagemErro } from "../lib/supabase";
export type Row = Record<string, any>;
export type Field = {
  name: string;
  label: string;
  type?: string;
  required?: boolean;
  options?: { value: string | number; label: string }[];
  min?: string;
  step?: string;
  maxLength?: number;
  allowCustom?: boolean;
  quickCreate?: {
    table: "frentes" | "equipes" | "servicos";
    label: string;
    placeholder: string;
    withUnit?: boolean;
  };
};
export default function Editor({
  title,
  fields,
  initial = {},
  onSave,
  onCreateOption,
  onFieldChange,
  onCancel,
  onDirtyChange,
  bimQuantities,
  taskPeople,
  taskMemberships,
  taskPeriods,
}: {
  title: string;
  fields: Field[];
  initial?: Row;
  onSave: (data: Row) => Promise<void>;
  onCreateOption?: (
    field: Field,
    data: { nome: string; unidade?: string },
  ) => Promise<{ value: string | number; label: string }>;
  onCancel: () => void;
  onFieldChange?: (name: string, value: string) => Partial<Row> | void;
  onDirtyChange?: (dirty: boolean) => void;
  bimQuantities?: Record<number, number>;
  taskPeople?: Row[];
  taskMemberships?: Row[];
  taskPeriods?: Row[];
}) {
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const guardLink = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      if (!event.target.closest('a[href], button[aria-label="Sair"]')) return;
      if (window.confirm("Descartar as alterações deste formulário?")) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guardLink, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guardLink, true);
    };
  }, [dirty]);
  const [creating, setCreating] = useState("");
  const [error, setError] = useState("");
  const [values, setValues] = useState<Row>(() => ({ ...initial }));
  const [participants, setParticipants] = useState<{ colaborador_id: number; funcao: string }[]>(() => initial._participantes || []);
  const [peopleSearch, setPeopleSearch] = useState("");
  const [personToAdd, setPersonToAdd] = useState("");
  function updateValue(name: string, value: string) {
    const derived = onFieldChange?.(name, value) || {};
    setValues((current) => ({ ...current, ...derived, [name]: value }));
  }
  const [customFields, setCustomFields] = useState<string[]>(() =>
    fields
      .filter(
        (field) =>
          field.allowCustom &&
          initial[field.name] &&
          !field.options?.some(
            (option) => String(option.value) === String(initial[field.name]),
          ),
      )
      .map((field) => field.name),
  );
  const [extraOptions, setExtraOptions] = useState<
    Record<string, { value: string | number; label: string }[]>
  >({});
  const [drafts, setDrafts] = useState<
    Record<string, { nome: string; unidade: string }>
  >({});

  async function createOption(field: Field) {
    if (!onCreateOption || !field.quickCreate) return;
    const draft = drafts[field.name] || { nome: "", unidade: "m²" };
    if (!draft.nome.trim()) return setError("Informe o nome do novo item.");
    setBusy(true);
    setError("");
    try {
      const option = await onCreateOption(field, {
        nome: draft.nome.trim(),
        unidade: field.quickCreate.withUnit ? draft.unidade || "m²" : undefined,
      });
      setExtraOptions((current) => ({
        ...current,
        [field.name]: [...(current[field.name] || []), option].filter(
          (candidate, index, all) =>
            all.findIndex(
              (item) => String(item.value) === String(candidate.value),
            ) === index &&
            !field.options?.some(
              (item) => String(item.value) === String(candidate.value),
            ),
        ),
      }));
      setValues((current) => ({ ...current, [field.name]: option.value }));
      setCreating("");
    } catch (cause) {
      setError(mensagemErro(cause));
    } finally {
      setBusy(false);
    }
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const data: Row = {};
    fields.forEach((field) => {
      const v = String(f.get(field.name) || "").trim();
      data[field.name] =
        v === ""
          ? null
          : field.type === "number" || field.name.endsWith("_id")
            ? Number(v)
            : v;
    });
    if (taskPeople) {
      data._participantes = participants;
      if (!data.equipe_id && participants.length === 0) return setError("Selecione uma equipe ou ao menos um participante.");
      if (participants.some((person) => !["encarregado", "oficial", "ajudante"].includes(person.funcao)))
        return setError("Defina a função de cada participante.");
      const taskDate = String(data.data || "");
      for (const person of participants) {
        const worker = taskPeople.find((item) => Number(item.id) === person.colaborador_id);
        if (!worker) return setError("Um participante não pertence a esta obra.");
        const periods = (taskPeriods || []).filter((period) => Number(period.colaborador_id) === person.colaborador_id);
        if (periods.length
          ? !periods.some((period) => period.data_admissao <= taskDate && (!period.data_desligamento || period.data_desligamento >= taskDate))
          : worker.data_admissao && worker.data_admissao > taskDate)
          return setError(worker.nome + " não estava admitido na data da tarefa.");
        if (data.equipe_id && !(taskMemberships || []).some((member) =>
          Number(member.equipe_id) === Number(data.equipe_id) &&
          Number(member.colaborador_id) === person.colaborador_id &&
          member.data_inicio <= taskDate && (!member.data_fim || member.data_fim >= taskDate)))
          return setError(worker.nome + " não integrava a equipe na data da tarefa. Ajuste a equipe ou remova a pessoa.");
      }
    }
    setBusy(true);
    setError("");
    try {
      await onSave(data);
      onDirtyChange?.(false);
      onCancel();
    } catch (e) {
      setError(mensagemErro(e));
    } finally {
      setBusy(false);
    }
  }
  function cancel() {
    if (dirty && !window.confirm("Descartar as alterações deste formulário?")) return;
    onDirtyChange?.(false);
    onCancel();
  }
  return (
    <section className="panel editor">
      <div className="section-heading">
        <h2>{title}</h2>
        <button className="secondary" disabled={busy} onClick={cancel}>
          Cancelar
        </button>
      </div>
      <form onSubmit={save} onChange={() => {
        setDirty(true);
        onDirtyChange?.(true);
      }}>
        <div className="form-grid">
          {fields.map((f) => {
            const options = [
              ...(f.options || []),
              ...(extraOptions[f.name] || []),
            ];
            const custom = customFields.includes(f.name);
            return (
              <div className="form-field" key={f.name}>
              <label htmlFor={`field-${f.name}`}>
                {f.label}
                {f.required ? " *" : ""}
              </label>
              {f.options && !custom ? (
                <select
                  id={`field-${f.name}`}
                  name={f.name}
                  required={f.required}
                  value={values[f.name] ?? ""}
                  onChange={(event) => {
                    if (event.target.value === "__custom__") {
                      setCustomFields((current) => [...current, f.name]);
                      setValues((current) => ({ ...current, [f.name]: "" }));
                    } else if (event.target.value === "__create__") {
                      setCreating(f.name);
                      setDrafts((current) => ({
                        ...current,
                        [f.name]: current[f.name] || { nome: "", unidade: "m²" },
                      }));
                    } else {
                      updateValue(f.name, event.target.value);
                    }
                  }}
                >
                  <option value="">Selecione</option>
                  {initial[f.name] &&
                    !options.some(
                      (o) => String(o.value) === String(initial[f.name]),
                    ) && (
                      <option value={initial[f.name]}>
                        Registro arquivado (#{initial[f.name]})
                      </option>
                    )}
                  {options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                  {f.allowCustom && (
                    <option value="__custom__">+ Acrescentar uma nova</option>
                  )}
                  {f.quickCreate && (
                    <option value="__create__">+ Acrescentar um novo</option>
                  )}
                </select>
              ) : f.type === "textarea" ? (
                <textarea
                  id={`field-${f.name}`}
                  name={f.name}
                  defaultValue={initial[f.name] ?? ""}
                  maxLength={4000}
                />
              ) : (
                <input
                  id={`field-${f.name}`}
                  name={f.name}
                  type={f.type || "text"}
                  required={f.required}
                  {...((f.name === "quantidade_meta" && bimQuantities) || (f.name === "data" && taskPeople)
                    ? { value: values[f.name] ?? "", onChange: (event: React.ChangeEvent<HTMLInputElement>) => updateValue(f.name, event.target.value) }
                    : { defaultValue: initial[f.name] ?? "" })}
                  min={f.min}
                  step={f.step}
                  maxLength={f.maxLength ?? 200}
                />
              )}
              {f.name === "quantidade_meta" && bimQuantities?.[Number(values.servico_id)] != null && (
                <button type="button" className="secondary" onClick={() => {
                  updateValue("quantidade_meta", String(bimQuantities[Number(values.servico_id)]));
                  setDirty(true);
                  onDirtyChange?.(true);
                }}>
                  Usar total BIM ({bimQuantities[Number(values.servico_id)]})
                </button>
              )}
              {custom && (
                <button
                  className="inline-link"
                  type="button"
                  onClick={() => {
                    setCustomFields((current) =>
                      current.filter((name) => name !== f.name),
                    );
                    setValues((current) => ({ ...current, [f.name]: "" }));
                  }}
                >
                  Voltar para a lista
                </button>
              )}
              {creating === f.name && f.quickCreate && (
                <div className="quick-create">
                  <p className="muted quick-create-hint">Este item será salvo no catálogo agora, mesmo se você cancelar o formulário.</p>
                  <input
                    aria-label={f.quickCreate.label}
                    placeholder={f.quickCreate.placeholder}
                    value={drafts[f.name]?.nome || ""}
                    onChange={(event) =>
                      setDrafts((current) => ({
                        ...current,
                        [f.name]: {
                          nome: event.target.value,
                          unidade: current[f.name]?.unidade || "m²",
                        },
                      }))
                    }
                  />
                  {f.quickCreate.withUnit && (
                    <select
                      aria-label="Unidade do novo serviço"
                      value={drafts[f.name]?.unidade || "m²"}
                      onChange={(event) =>
                        setDrafts((current) => ({
                          ...current,
                          [f.name]: {
                            nome: current[f.name]?.nome || "",
                            unidade: event.target.value,
                          },
                        }))
                      }
                    >
                      {["m²", "m³", "m", "un", "kg", "h", "%"].map((unit) => (
                        <option value={unit} key={unit}>{unit}</option>
                      ))}
                    </select>
                  )}
                  <div className="task-actions">
                    <button
                      className="primary"
                      type="button"
                      disabled={busy}
                      onClick={() => void createOption(f)}
                    >
                      Criar no catálogo e selecionar
                    </button>
                    <button
                      className="secondary"
                      type="button"
                      disabled={busy}
                      onClick={() => setCreating("")}
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
              </div>
            );
          })}
        </div>
        {taskPeople && <div className="form-field" style={{ marginTop: 16 }}>
          <label htmlFor="task-people-search">Participantes da tarefa</label>
          <input id="task-people-search" placeholder="Buscar pessoa" value={peopleSearch}
            onChange={(event) => setPeopleSearch(event.target.value)} />
          <div className="task-actions">
            <select aria-label="Pessoa a adicionar" value={personToAdd}
              onChange={(event) => setPersonToAdd(event.target.value)}>
              <option value="">Selecione uma pessoa</option>
              {taskPeople.filter((person) =>
                !participants.some((selected) => selected.colaborador_id === Number(person.id)) &&
                (!values.equipe_id || (taskMemberships || []).some((membership) => Number(membership.equipe_id) === Number(values.equipe_id) && Number(membership.colaborador_id) === Number(person.id) && membership.data_inicio <= values.data && (!membership.data_fim || membership.data_fim >= values.data))) &&
                person.nome.toLocaleLowerCase("pt-BR").includes(peopleSearch.toLocaleLowerCase("pt-BR"))
              ).map((person) => <option key={person.id} value={person.id}>{person.nome}</option>)}
            </select>
            <button type="button" className="secondary" onClick={() => {
              if (!personToAdd) return;
              const id = Number(personToAdd);
              if (participants.some((person) => person.colaborador_id === id)) return setError("Esta pessoa já participa da tarefa.");
              setParticipants((current) => [...current, { colaborador_id: id, funcao: "" }]);
              setPersonToAdd(""); setPeopleSearch(""); setDirty(true); onDirtyChange?.(true);
            }}>Adicionar</button>
          </div>
          {participants.map((person) => <div className="task-actions" key={person.colaborador_id}>
            <span>{taskPeople.find((worker) => Number(worker.id) === person.colaborador_id)?.nome || "Pessoa indisponível"}</span>
            <select aria-label={"Função de " + (taskPeople.find((worker) => Number(worker.id) === person.colaborador_id)?.nome || person.colaborador_id)}
              value={person.funcao} onChange={(event) => {
                setParticipants((current) => current.map((item) => item.colaborador_id === person.colaborador_id ? { ...item, funcao: event.target.value } : item));
                setDirty(true); onDirtyChange?.(true);
              }}>
              <option value="">Defina a função</option>
              <option value="encarregado">Encarregado</option>
              <option value="oficial">Oficial</option>
              <option value="ajudante">Ajudante</option>
            </select>
            <button type="button" className="secondary" onClick={() => {
              setParticipants((current) => current.filter((item) => item.colaborador_id !== person.colaborador_id));
              setDirty(true); onDirtyChange?.(true);
            }}>Remover</button>
          </div>)}
        </div>}
        {error && (
          <p className="alert error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {busy ? "Salvando…" : "Salvar"}
        </button>
      </form>
    </section>
  );
}
