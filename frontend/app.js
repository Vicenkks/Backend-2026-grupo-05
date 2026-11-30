import * as api from "./api.js";

// ---------- Utilidades ----------

const $ = (selector) => document.querySelector(selector);

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  // textContent evita inyectar HTML con datos que vienen de la API.
  for (const child of children.flat()) {
    if (child === null || child === undefined) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

let toastTimer;
function toast(message, kind = "ok") {
  const box = $("#toast");
  box.textContent = message;
  box.className = `toast toast-${kind}`;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.hidden = true), 4000);
}

const DIAS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const TIPOS = { sala_reunion: "Sala de reunión", escritorio: "Escritorio", oficina: "Oficina" };
const ESTADOS_ESPACIO = { activo: "Activo", inactivo: "Inactivo", mantenimiento: "Mantenimiento" };
const ESTADOS_RESERVA = { pendiente: "Pendiente", confirmada: "Confirmada", cancelada: "Cancelada" };

const fechaHora = new Intl.DateTimeFormat("es-CL", { dateStyle: "medium", timeStyle: "short" });
const hora = (value) => (value || "").slice(0, 5);
const badge = (text, kind) => el("span", { class: `badge badge-${kind}` }, text);
const siNo = (value) => badge(value ? "Activa" : "Inactiva", value ? "ok" : "off");

/** Convierte el valor de <input type="datetime-local"> a ISO con la zona horaria local. */
function toIsoWithOffset(value) {
  const date = new Date(value);
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  const pad = (n) => String(n).padStart(2, "0");
  return `${value.length === 16 ? `${value}:00` : value}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

// ---------- Estado ----------

const state = {
  user: null,
  resource: "reservas",
  pagina: 1,
  filtros: {},
  espacios: new Map(),
  empresas: new Map(),
  resetToken: null,
};

const isAdmin = () => state.user?.role === "admin";
const espacioNombre = (id) => state.espacios.get(id)?.nombre ?? "—";
const empresaNombre = (id) => state.empresas.get(id)?.nombre ?? "—";
const opcionesEspacios = () => [...state.espacios.values()].map((e) => [e.id, e.nombre]);
const opcionesEmpresas = () => [...state.empresas.values()].map((e) => [e.id, e.nombre]);

async function cargarCatalogos() {
  const [espacios, empresas] = await Promise.all([
    api.listAll("/espacios"),
    api.listAll("/empresas"),
  ]);
  state.espacios = new Map(espacios.map((e) => [e.id, e]));
  state.empresas = new Map(empresas.map((e) => [e.id, e]));
}

// ---------- Definición de recursos ----------

const RESOURCES = {
  reservas: {
    title: "Reservas",
    columns: [
      ["Espacio", (r) => espacioNombre(r.espacio_id)],
      ["Empresa", (r) => empresaNombre(r.empresa_id)],
      ["Inicio", (r) => fechaHora.format(new Date(r.fecha_inicio))],
      ["Fin", (r) => fechaHora.format(new Date(r.fecha_fin))],
      ["Estado", (r) => badge(ESTADOS_RESERVA[r.estado] ?? r.estado, r.estado)],
    ],
    filters: () => [
      { name: "estado", label: "Estado", options: Object.entries(ESTADOS_RESERVA) },
      { name: "espacio_id", label: "Espacio", options: opcionesEspacios() },
      { name: "empresa_id", label: "Empresa", options: opcionesEmpresas() },
    ],
    fields: () => [
      { name: "espacio_id", label: "Espacio", type: "select", options: opcionesEspacios(), required: true },
      { name: "empresa_id", label: "Empresa", type: "select", options: opcionesEmpresas(), required: true },
      { name: "fecha_inicio", label: "Inicio", type: "datetime-local", required: true },
      { name: "fecha_fin", label: "Fin", type: "datetime-local", required: true },
    ],
    toBody: (data) => ({
      ...data,
      fecha_inicio: toIsoWithOffset(data.fecha_inicio),
      fecha_fin: toIsoWithOffset(data.fecha_fin),
    }),
    editable: false,
    actions: (r) =>
      r.estado === "cancelada"
        ? []
        : [{
            label: "Cancelar",
            kind: "danger",
            confirm: "¿Cancelar esta reserva?",
            run: () => api.request(`/reservas/${r.id}/cancelar`, { method: "POST" }),
            done: "Reserva cancelada.",
          }],
  },

  espacios: {
    title: "Espacios",
    query: { ordenar_por: "nombre", direccion: "asc" },
    columns: [
      ["Nombre", (e) => e.nombre],
      ["Tipo", (e) => TIPOS[e.tipo] ?? e.tipo],
      ["Capacidad", (e) => e.capacidad],
      ["Estado", (e) => badge(ESTADOS_ESPACIO[e.estado] ?? e.estado, e.estado)],
    ],
    filters: () => [
      { name: "tipo", label: "Tipo", options: Object.entries(TIPOS) },
      { name: "estado", label: "Estado", options: Object.entries(ESTADOS_ESPACIO) },
    ],
    fields: () => [
      { name: "nombre", label: "Nombre", type: "text", required: true, maxlength: 100 },
      { name: "tipo", label: "Tipo", type: "select", options: Object.entries(TIPOS), required: true },
      { name: "capacidad", label: "Capacidad", type: "number", required: true, min: 1 },
      { name: "estado", label: "Estado", type: "select", options: Object.entries(ESTADOS_ESPACIO), required: true },
    ],
    toBody: (data) => ({ ...data, capacidad: Number(data.capacidad) }),
    editable: true,
    catalog: true,
  },

  empresas: {
    title: "Empresas",
    columns: [
      ["Nombre", (e) => e.nombre],
      ["RUT", (e) => e.rut],
      ["Contacto", (e) => e.contacto],
      ["Estado", (e) => siNo(e.activa)],
    ],
    filters: () => [
      { name: "activa", label: "Estado", options: [["true", "Activas"], ["false", "Inactivas"]] },
    ],
    fields: () => [
      { name: "nombre", label: "Nombre", type: "text", required: true, maxlength: 150 },
      { name: "rut", label: "RUT", type: "text", required: true, minlength: 8, maxlength: 12, placeholder: "12345678-5" },
      { name: "contacto", label: "Contacto", type: "text", required: true, maxlength: 150 },
      { name: "activa", label: "Activa", type: "checkbox", default: true },
    ],
    editable: true,
    catalog: true,
  },

  disponibilidades: {
    title: "Disponibilidades",
    columns: [
      ["Espacio", (d) => espacioNombre(d.espacio_id)],
      ["Día", (d) => DIAS[d.dia_semana]],
      ["Apertura", (d) => hora(d.hora_apertura)],
      ["Cierre", (d) => hora(d.hora_cierre)],
      ["Estado", (d) => siNo(d.activa)],
    ],
    filters: () => [
      { name: "espacio_id", label: "Espacio", options: opcionesEspacios() },
      { name: "dia_semana", label: "Día", options: DIAS.map((d, i) => [String(i), d]) },
    ],
    fields: () => [
      { name: "espacio_id", label: "Espacio", type: "select", options: opcionesEspacios(), required: true },
      { name: "dia_semana", label: "Día", type: "select", options: DIAS.map((d, i) => [String(i), d]), required: true },
      { name: "hora_apertura", label: "Apertura", type: "time", required: true },
      { name: "hora_cierre", label: "Cierre", type: "time", required: true },
      { name: "activa", label: "Activa", type: "checkbox", default: true },
    ],
    toBody: (data) => ({ ...data, dia_semana: Number(data.dia_semana) }),
    toForm: (d) => ({ ...d, dia_semana: String(d.dia_semana), hora_apertura: hora(d.hora_apertura), hora_cierre: hora(d.hora_cierre) }),
    editable: true,
  },
};

// ---------- Listado ----------

function renderFilters() {
  const config = RESOURCES[state.resource];
  const box = $("#filters");
  box.replaceChildren(
    ...config.filters().map((filter) =>
      el(
        "select",
        {
          "aria-label": filter.label,
          onchange: (event) => {
            state.filtros[filter.name] = event.target.value;
            state.pagina = 1;
            loadTable();
          },
        },
        el("option", { value: "" }, `${filter.label}: todos`),
        filter.options.map(([value, label]) =>
          el("option", { value, selected: state.filtros[filter.name] === value }, label),
        ),
      ),
    ),
  );
}

async function loadTable() {
  const name = state.resource;
  const config = RESOURCES[name];
  const params = new URLSearchParams({ pagina: state.pagina, limite: 10, ...config.query });
  for (const [key, value] of Object.entries(state.filtros)) if (value) params.set(key, value);

  let data;
  try {
    data = await api.request(`/${name}?${params}`);
  } catch (error) {
    return handleError(error);
  }
  if (name !== state.resource) return; // el usuario cambió de pestaña mientras cargaba

  const showActions = isAdmin();
  $("#table-head").replaceChildren(
    ...config.columns.map(([label]) => el("th", {}, label)),
    showActions ? el("th", { class: "actions-col" }, "") : null,
  );
  $("#table-body").replaceChildren(
    ...data.items.map((item) =>
      el(
        "tr",
        {},
        config.columns.map(([, value]) => el("td", {}, value(item))),
        showActions ? el("td", { class: "actions-col" }, rowActions(config, item)) : null,
      ),
    ),
  );
  $("#empty").hidden = data.items.length > 0;
  $("#page-info").textContent = `Página ${data.pagina} de ${Math.max(data.total_paginas, 1)} · ${data.total} registros`;
  $("#prev").disabled = data.pagina <= 1;
  $("#next").disabled = data.pagina >= data.total_paginas;
}

function rowActions(config, item) {
  const actions = [];
  if (config.editable) {
    actions.push({ label: "Editar", run: () => openForm(item) });
    actions.push({
      label: "Eliminar",
      kind: "danger",
      confirm: "¿Eliminar este registro? Esta acción no se puede deshacer.",
      run: () => api.request(`/${state.resource}/${item.id}`, { method: "DELETE" }),
      done: "Registro eliminado.",
    });
  }
  if (config.actions) actions.push(...config.actions(item));

  return el(
    "div",
    { class: "row-actions" },
    actions.map((action) =>
      el(
        "button",
        {
          type: "button",
          class: `btn btn-small ${action.kind === "danger" ? "btn-danger" : "btn-ghost"}`,
          onclick: async () => {
            if (action.confirm && !confirm(action.confirm)) return;
            try {
              await action.run();
              if (action.done) {
                toast(action.done);
                if (config.catalog) await cargarCatalogos();
                await loadTable();
              }
            } catch (error) {
              handleError(error);
            }
          },
        },
        action.label,
      ),
    ),
  );
}

function selectResource(name) {
  state.resource = name;
  state.pagina = 1;
  state.filtros = {};
  for (const tab of document.querySelectorAll("[data-resource]")) {
    tab.classList.toggle("active", tab.dataset.resource === name);
  }
  const config = RESOURCES[name];
  $("#resource-title").textContent = config.title;
  $("#create").hidden = !isAdmin();
  renderFilters();
  loadTable();
}

// ---------- Formulario (crear / editar) ----------

let editing = null;

function buildField(field, value) {
  if (field.type === "checkbox") {
    return el(
      "label",
      { class: "check" },
      el("input", { type: "checkbox", name: field.name, checked: value ?? field.default ?? false }),
      field.label,
    );
  }
  const input =
    field.type === "select"
      ? el(
          "select",
          { name: field.name, required: field.required },
          el("option", { value: "" }, "Selecciona…"),
          field.options.map(([v, label]) => el("option", { value: v, selected: String(value ?? "") === v }, label)),
        )
      : el("input", {
          type: field.type,
          name: field.name,
          required: field.required,
          min: field.min,
          minLength: field.minlength,
          maxLength: field.maxlength,
          placeholder: field.placeholder,
          value: value ?? "",
        });
  return el("label", {}, field.label, input);
}

function openForm(item = null) {
  const config = RESOURCES[state.resource];
  editing = item;
  const values = item ? (config.toForm ? config.toForm(item) : item) : {};
  $("#dialog-title").textContent = `${item ? "Editar" : "Nuevo"} · ${config.title.toLowerCase()}`;
  $("#dialog-fields").replaceChildren(...config.fields().map((f) => buildField(f, values[f.name])));
  $("#dialog-error").hidden = true;
  $("#dialog").showModal();
}

async function submitForm(event) {
  if (event.submitter?.value === "cancel") return; // method="dialog" cierra solo
  event.preventDefault();
  const form = event.target;
  if (!form.reportValidity()) return;

  const config = RESOURCES[state.resource];
  const data = {};
  for (const field of config.fields()) {
    const input = form.elements[field.name];
    data[field.name] = field.type === "checkbox" ? input.checked : input.value;
  }
  const body = config.toBody ? config.toBody(data) : data;

  try {
    if (editing) {
      await api.request(`/${state.resource}/${editing.id}`, { method: "PUT", body });
    } else {
      await api.request(`/${state.resource}`, { method: "POST", body });
    }
  } catch (error) {
    if (error.status === 401) return handleError(error);
    $("#dialog-error").textContent = error.message;
    $("#dialog-error").hidden = false;
    return;
  }
  $("#dialog").close();
  toast(editing ? "Cambios guardados." : "Registro creado.");
  if (config.catalog) await cargarCatalogos();
  if (config.catalog || state.resource === "reservas") renderFilters();
  loadTable();
}

// ---------- Sesión ----------

function handleError(error) {
  if (error.status === 401) {
    api.clearSession();
    showAuth();
    toast("Tu sesión expiró. Ingresa nuevamente.", "error");
    return;
  }
  toast(error.message || "No se pudo completar la operación.", "error");
}

function showAuthForm(name) {
  for (const id of ["login", "register", "recovery", "reset"]) {
    $(`#${id}-form`).hidden = id !== name;
  }
  for (const tab of document.querySelectorAll("[data-auth-tab]")) {
    const target = tab.dataset.authTab === "registro" ? "register" : "login";
    tab.classList.toggle("active", target === name);
  }
}

function showAuth() {
  state.user = null;
  state.resource = "reservas";
  $("#session").hidden = true;
  $("#app-view").hidden = true;
  $("#auth-view").hidden = false;
  showAuthForm("login");
}

async function enterApp() {
  state.user = await api.me();
  await cargarCatalogos();
  $("#session-email").textContent = state.user.email;
  $("#session-role").textContent = isAdmin() ? "Administrador" : "Lector";
  $("#session-role").className = `badge ${isAdmin() ? "badge-admin" : "badge-off"}`;
  $("#session").hidden = false;
  $("#auth-view").hidden = true;
  $("#app-view").hidden = false;
  selectResource(state.resource);
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function withBusy(form, action) {
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    await action();
  } catch (error) {
    toast(error.message || "No se pudo completar la operación.", "error");
  } finally {
    button.disabled = false;
  }
}

// ---------- Eventos ----------

$("#login-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  withBusy(form, async () => {
    const { email, password } = formData(form);
    await api.login(email, password);
    form.reset();
    await enterApp();
  });
});

$("#register-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  withBusy(form, async () => {
    const { email, password } = formData(form);
    await api.register(email, password);
    await api.login(email, password);
    form.reset();
    toast("Cuenta creada. Tu cuenta tiene rol de lector.");
    await enterApp();
  });
});

$("#recovery-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  withBusy(form, async () => {
    state.resetToken = await api.requestRecovery(formData(form).email);
    form.reset();
    showAuthForm("reset");
  });
});

$("#reset-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  withBusy(form, async () => {
    await api.resetPassword(state.resetToken, formData(form).password);
    state.resetToken = null;
    form.reset();
    showAuthForm("login");
    toast("Contraseña actualizada. Ingresa con la nueva contraseña.");
  });
});

for (const tab of document.querySelectorAll("[data-auth-tab]")) {
  tab.addEventListener("click", () =>
    showAuthForm(tab.dataset.authTab === "registro" ? "register" : "login"),
  );
}
$("#forgot").addEventListener("click", () => showAuthForm("recovery"));
for (const back of document.querySelectorAll("[data-back-login]")) {
  back.addEventListener("click", () => showAuthForm("login"));
}

$("#logout").addEventListener("click", async () => {
  try {
    await api.logout();
  } catch {
    // Aunque falle la llamada, la sesión local se descarta.
  }
  showAuth();
});

for (const tab of document.querySelectorAll("[data-resource]")) {
  tab.addEventListener("click", () => selectResource(tab.dataset.resource));
}
$("#create").addEventListener("click", () => openForm());
$("#dialog-form").addEventListener("submit", submitForm);
$("#prev").addEventListener("click", () => {
  state.pagina -= 1;
  loadTable();
});
$("#next").addEventListener("click", () => {
  state.pagina += 1;
  loadTable();
});

// ---------- Inicio ----------

// Si hay una cookie de sesión válida, se recupera la sesión al recargar la página.
(async () => {
  if (await api.refresh()) {
    try {
      await enterApp();
      return;
    } catch (error) {
      api.clearSession();
    }
  }
  showAuth();
})();
