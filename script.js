// ─── script.js — PeerFlow: Autor + Revisor + Editor ──────────────────────────
import { initializeApp }             from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore, collection,
         addDoc, getDocs, getDoc,
         doc, updateDoc,
         orderBy, query }            from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// ─── Firebase config ──────────────────────────────────────────────────────────
const firebaseConfig = {
  apiKey:            "AIzaSyCC2_BLhUNSMK6-TNzLO4jQPSNglR4XIfQ",
  authDomain:        "ingsoftware-6224c.firebaseapp.com",
  projectId:         "ingsoftware-6224c",
  storageBucket:     "ingsoftware-6224c.appspot.com",
  messagingSenderId: "405679517047",
  appId:             "1:405679517047:web:ac3933011b0946a36ac572"
};

const app = initializeApp(firebaseConfig);
const db  = getFirestore(app);

// ─── Cloudinary config ────────────────────────────────────────────────────────
const CLOUDINARY_CLOUD  = "dgunf5rgu";
const CLOUDINARY_PRESET = "subirPDFS";

// ─── IndexedDB helper ─────────────────────────────────────────────────────────
const DB_NAME    = "revisionesDB";
const DB_VERSION = 1;
const STORE_NAME = "pendientes";

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const idb = e.target.result;
      if (!idb.objectStoreNames.contains(STORE_NAME)) {
        idb.createObjectStore(STORE_NAME, { keyPath: "localId", autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

async function saveToIndexedDB(record) {
  const idb   = await openDB();
  const tx    = idb.transaction(STORE_NAME, "readwrite");
  const store = tx.objectStore(STORE_NAME);
  return new Promise((resolve, reject) => {
    const req = store.add(record);
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

async function getAllPending() {
  const idb   = await openDB();
  const tx    = idb.transaction(STORE_NAME, "readonly");
  const store = tx.objectStore(STORE_NAME);
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

async function deleteFromIndexedDB(localId) {
  const idb   = await openDB();
  const tx    = idb.transaction(STORE_NAME, "readwrite");
  const store = tx.objectStore(STORE_NAME);
  return new Promise((resolve, reject) => {
    const req = store.delete(localId);
    req.onsuccess = () => resolve();
    req.onerror   = () => reject(req.error);
  });
}

// ─── AbortController para cancelar subida ────────────────────────────────────
let uploadController = null;

// ─── Cloudinary upload ────────────────────────────────────────────────────────
async function uploadToCloudinary(file) {
  uploadController = new AbortController();

  // Generamos un public_id único con extensión .pdf explícita
  const timestamp = Date.now();
  const safeName  = file.name.replace(/[^a-zA-Z0-9]/g, "_").replace(/_pdf$/i, "");
  const publicId  = `peerflow_${timestamp}_${safeName}`;

  const formData = new FormData();
  formData.append("file", file);
  formData.append("upload_preset", CLOUDINARY_PRESET);
  formData.append("public_id", publicId);
  // Forzar resource_type auto para que Cloudinary detecte PDF correctamente
  formData.append("resource_type", "auto");

  // Intentar subir como "auto" primero (detecta PDF automáticamente)
  let res = await fetch(
    `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD}/auto/upload`,
    { method: "POST", body: formData, signal: uploadController.signal }
  );

  // Si falla con auto, intentar con raw
  if (!res.ok) {
    const formData2 = new FormData();
    formData2.append("file", file);
    formData2.append("upload_preset", CLOUDINARY_PRESET);
    formData2.append("public_id", publicId);
    res = await fetch(
      `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD}/raw/upload`,
      { method: "POST", body: formData2, signal: uploadController.signal }
    );
  }

  if (!res.ok) throw new Error("Error al subir a Cloudinary");
  const data = await res.json();

  // Construir URL final siempre con extensión .pdf
  let url = data.secure_url;
  if (!url.toLowerCase().endsWith(".pdf")) url += ".pdf";

  return url;
}

// ─── Firestore helpers ────────────────────────────────────────────────────────
async function saveToFirestore(record) {
  await addDoc(collection(db, "revisiones"), {
    name:         record.name,
    authorName:   record.authorName   || "",
    articleTitle: record.articleTitle || record.name,
    comment:      record.comment,
    date:         record.date,
    pdfUrl:       record.pdfUrl,
    status:       "Enviado",
    reviewers:    [],
    reviews:      []
  });
}

async function getAllArticles() {
  const q    = query(collection(db, "revisiones"), orderBy("date", "desc"));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// ─── DOM refs ─────────────────────────────────────────────────────────────────
const MAX_SIZE_BYTES = 10 * 1024 * 1024;
const dropZone       = document.getElementById("dropZone");
const fileInput      = document.getElementById("pdfFile");
const fileInfo       = document.getElementById("fileInfo");
const messageDiv     = document.getElementById("feedbackMessage");
const commentInput   = document.getElementById("userComment");
const submitBtn      = document.getElementById("submitBtn");
const statusDot      = document.getElementById("statusDot");
const statusText     = document.getElementById("statusText");
const syncBtn        = document.getElementById("syncBtn");
const pendingSection = document.getElementById("pendingSection");
const pendingList    = document.getElementById("pendingList");
const historyList    = document.getElementById("historyList");

let selectedFile     = null;
let activeFilter     = "all";
let currentArticleId = null;

// ─── UI helpers ───────────────────────────────────────────────────────────────
function validateFile(file) {
  if (!file)                           return "Selecciona un archivo.";
  if (file.type !== "application/pdf") return "Solo se admiten archivos PDF.";
  if (file.size > MAX_SIZE_BYTES)      return "El archivo es demasiado grande (máx 10 MB).";
  return null;
}

function updateUI(file) {
  selectedFile = file;
  if (file) {
    fileInfo.innerHTML = `
      <span style="display:flex;align-items:center;gap:8px;">
        <strong>Seleccionado:</strong> ${file.name}
        <button type="button" onclick="clearFile()"
          title="Quitar archivo"
          style="background:none;border:none;cursor:pointer;color:var(--danger);
                 font-size:16px;line-height:1;padding:0 2px;font-weight:700;">✕</button>
      </span>`;
    messageDiv.style.display = "none";
  } else {
    fileInfo.innerHTML = "";
  }
}

window.clearFile = function() {
  selectedFile     = null;
  fileInput.value  = "";
  fileInfo.innerHTML = "";
};

function showMessage(msg, type) {
  const icons = { success: "✓", error: "✕", offline: "📶" };
  messageDiv.className     = `message ${type}`;
  messageDiv.textContent   = `${icons[type] || ""} ${msg}`;
  messageDiv.style.display = "block";
}

function setLoading(loading) {
  submitBtn.disabled = loading;
  submitBtn.querySelector(".btn-text").style.display   = loading ? "none"   : "inline";
  submitBtn.querySelector(".btn-loader").style.display = loading ? "inline" : "none";
}

// Mostrar/ocultar botón cancelar
function setCancelVisible(visible) {
  const btn = document.getElementById("cancelUploadBtn");
  if (btn) btn.style.display = visible ? "inline-block" : "none";
}

function statusBadge(status) {
  const map = {
    "Enviado":     ["badge badge-sent",    "Enviado"],
    "En Revisión": ["badge badge-review",  "En Revisión"],
    "Aceptado":    ["badge badge-decided", "Aceptado"],
    "Rechazado":   ["badge badge-reject",  "Rechazado"],
  };
  const [cls, label] = map[status] || ["badge badge-default", status];
  return `<span class="${cls}">${label}</span>`;
}

function daysLeft(deadline) {
  if (!deadline) return null;
  return Math.ceil((new Date(deadline) - new Date()) / 86400000);
}

// ─── Visor PDF ────────────────────────────────────────────────────────────────
function openPdfViewer(pdfUrl) {
  const existing = document.getElementById("pdfViewerModal");
  if (existing) existing.remove();

  const modal = document.createElement("div");
  modal.id = "pdfViewerModal";
  modal.style.cssText = `
    position:fixed;inset:0;z-index:1000;
    display:flex;align-items:center;justify-content:center;
    background:rgba(26,26,46,0.7);
    backdrop-filter:blur(6px);
    padding:16px;
  `;

  modal.innerHTML = `
    <div style="
      background:var(--surface);width:100%;max-width:960px;
      height:calc(100vh - 32px);border-radius:16px;overflow:hidden;
      display:flex;flex-direction:column;
      box-shadow:0 24px 80px rgba(0,0,0,0.4);
    ">
      <div style="
        display:flex;align-items:center;justify-content:space-between;
        padding:11px 18px;border-bottom:1px solid var(--border);
        flex-shrink:0;gap:10px;
      ">
        <span style="font-family:'DM Serif Display',serif;font-size:16px;color:var(--text);">
          Visor de PDF
        </span>
        <div style="display:flex;gap:8px;align-items:center;">
          <a href="${pdfUrl}" target="_blank" rel="noopener"
             style="font-size:12px;color:var(--accent);font-weight:600;text-decoration:none;
                    border:1px solid var(--border);padding:4px 12px;border-radius:7px;
                    background:var(--bg);">
            Abrir en pestaña &#8599;
          </a>
          <button onclick="document.getElementById('pdfViewerModal').remove()"
            style="background:none;border:none;font-size:21px;color:var(--muted);
                   cursor:pointer;padding:2px 7px;border-radius:6px;line-height:1;">&#x2715;</button>
        </div>
      </div>

      <div style="flex:1;position:relative;overflow:hidden;background:#525659;">
        <div id="pdfSpinner" style="
          position:absolute;inset:0;z-index:3;
          display:flex;flex-direction:column;align-items:center;justify-content:center;
          color:#fff;gap:12px;pointer-events:none;
        ">
          <div style="
            width:38px;height:38px;
            border:3px solid rgba(255,255,255,0.15);
            border-top-color:#fff;border-radius:50%;
            animation:pdfSpin .8s linear infinite;
          "></div>
          <div style="font-size:13px;opacity:0.8;">Cargando PDF...</div>
        </div>

        <object
          id="pdfObject"
          data="${pdfUrl}"
          type="application/pdf"
          style="width:100%;height:100%;border:none;display:block;">
          <!-- Fallback si object no funciona -->
          <div style="
            display:flex;flex-direction:column;align-items:center;justify-content:center;
            height:100%;color:#fff;gap:14px;text-align:center;padding:32px;
          ">
            <div style="font-size:15px;font-weight:600;">Tu navegador no puede mostrar el PDF aqui</div>
            <a href="${pdfUrl}" target="_blank" rel="noopener"
               style="background:#fff;color:#1a1a2e;font-weight:600;font-size:13px;
                      padding:9px 22px;border-radius:9px;text-decoration:none;">
              Abrir en nueva pestana &#8599;
            </a>
          </div>
        </object>
      </div>
    </div>
    <style>@keyframes pdfSpin{to{transform:rotate(360deg);}}</style>
  `;

  modal.addEventListener("click", e => { if (e.target === modal) modal.remove(); });
  document.body.appendChild(modal);

  // Ocultar spinner cuando el object cargue
  const obj     = modal.querySelector("#pdfObject");
  const spinner = modal.querySelector("#pdfSpinner");

  obj.addEventListener("load", () => { spinner.style.display = "none"; });
  // Timeout fallback por si load no dispara
  setTimeout(() => { spinner.style.display = "none"; }, 3000);
}

window.openPdfViewer = openPdfViewer;

// ─── Status bar ───────────────────────────────────────────────────────────────
function updateStatusBar() {
  const online = navigator.onLine;
  statusDot.className    = "status-dot " + (online ? "online" : "offline");
  statusText.textContent = online ? "Conectado — sincronización activa" : "Sin conexión — modo offline";
  syncBtn.style.display  = online ? "block" : "none";
}

// ─── Role tabs ────────────────────────────────────────────────────────────────
document.querySelectorAll(".role-tab").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".role-tab").forEach(t => {
      t.classList.remove("active");
      t.setAttribute("aria-selected", "false");
    });
    btn.classList.add("active");
    btn.setAttribute("aria-selected", "true");

    const role = btn.dataset.role;
    document.querySelectorAll(".panel").forEach(p => p.classList.remove("active"));
    document.getElementById(`panel-${role}`).classList.add("active");

    if (role === "revisor") renderReviewerPanel();
    if (role === "editor")  renderEditorPanel();
  });
});

// ─── Pending panel ────────────────────────────────────────────────────────────
async function renderPending() {
  const items = await getAllPending();
  if (items.length === 0) {
    pendingSection.style.display = "none";
    return;
  }
  pendingSection.style.display = "block";
  pendingList.innerHTML = items.map(item => `
    <li>
      <span class="pending-name">◧ ${item.articleTitle || item.name}</span>
      <span class="pending-date">${new Date(item.date).toLocaleString("es-MX")}</span>
      <span class="pending-badge">PENDIENTE</span>
    </li>
  `).join("");
}

// ─── History panel (Autor) ────────────────────────────────────────────────────
async function renderHistory() {
  try {
    const articles = await getAllArticles();
    if (!articles.length) {
      historyList.innerHTML = '<p class="empty-msg">No hay envíos aún.</p>';
      return;
    }
    historyList.innerHTML = articles.map(d => `
      <div class="history-item">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <span class="h-name">${d.articleTitle || d.name}</span>
          ${statusBadge(d.status)}
        </div>
        ${d.authorName ? `<div style="font-size:12px;color:var(--muted)">por ${d.authorName}</div>` : ""}
        ${d.comment    ? `<p class="h-comment">${d.comment}</p>` : ""}
        <div class="h-meta">
          <span>🕐 ${new Date(d.date).toLocaleString("es-MX")}</span>
          ${d.pdfUrl
            ? `<button class="h-link" onclick="openPdfViewer('${d.pdfUrl}')"
                style="background:none;border:none;cursor:pointer;padding:0;font-family:inherit;">
                Ver PDF ↗
               </button>`
            : ""}
          ${d.reviews?.length ? `<span>💬 ${d.reviews.length} revisión(es)</span>` : ""}
        </div>
      </div>
    `).join("");
  } catch (err) {
    historyList.innerHTML = '<p class="empty-msg">Sin conexión — historial no disponible.</p>';
  }
}

// ─── REVISOR PANEL ────────────────────────────────────────────────────────────
async function renderReviewerPanel() {
  const listEl = document.getElementById("reviewerArticleList");
  listEl.innerHTML = '<p class="empty-msg">Cargando...</p>';

  try {
    let articles = await getAllArticles();
    const assigned = articles.filter(a => a.reviewers && a.reviewers.length > 0);

    if      (activeFilter === "pending")    articles = assigned.filter(a => a.status === "Enviado");
    else if (activeFilter === "inprogress") articles = assigned.filter(a => a.status === "En Revisión");
    else if (activeFilter === "done")       articles = assigned.filter(a => ["Aceptado","Rechazado"].includes(a.status));
    else articles = assigned;

    if (!articles.length) {
      listEl.innerHTML = '<p class="empty-msg">No hay artículos que coincidan.</p>';
      return;
    }

    listEl.innerHTML = articles.map(a => {
      const deadline = a.reviewers?.[0]?.deadline;
      const days     = daysLeft(deadline);
      const daysHtml = days !== null
        ? `<span class="${days <= 3 ? "deadline-warn" : "deadline-ok"}">⏱ ${days >= 0 ? days + " días restantes" : "Vencido"}</span>`
        : "";

      return `
        <div class="article-card" data-id="${a.id}" data-filter="${getFilterKey(a.status)}">
          <div class="article-card-header">
            <div class="article-card-title">${a.articleTitle || a.name}</div>
            ${statusBadge(a.status)}
          </div>
          <div class="article-card-meta">
            <span>✍ ${a.authorName || "Autor desconocido"}</span>
            <span>📅 ${new Date(a.date).toLocaleDateString("es-MX")}</span>
            ${daysHtml}
          </div>
          ${a.comment ? `<p style="font-size:13px;color:var(--text2)">${a.comment}</p>` : ""}
          <div class="article-card-actions">
            ${a.pdfUrl
              ? `<button class="btn-ghost btn-sm" onclick="openPdfViewer('${a.pdfUrl}')">Ver PDF ↗</button>`
              : ""}
            <button class="btn-primary btn-sm" onclick="openReviewModal('${a.id}')">
              ${a.reviews?.length ? "Actualizar revisión" : "Escribir revisión"}
            </button>
          </div>
        </div>
      `;
    }).join("");
  } catch (err) {
    listEl.innerHTML = '<p class="empty-msg">Error al cargar artículos.</p>';
    console.error(err);
  }
}

function getFilterKey(status) {
  if (status === "Enviado")                         return "pending";
  if (status === "En Revisión")                     return "inprogress";
  if (["Aceptado","Rechazado"].includes(status))    return "done";
  return "all";
}

// Filter chips
document.querySelectorAll(".filter-chip").forEach(chip => {
  chip.addEventListener("click", () => {
    document.querySelectorAll(".filter-chip").forEach(c => c.classList.remove("active"));
    chip.classList.add("active");
    activeFilter = chip.dataset.filter;
    renderReviewerPanel();
  });
});

// ─── Modal de revisión ────────────────────────────────────────────────────────
window.openReviewModal = async function(articleId) {
  currentArticleId = articleId;
  const modal = document.getElementById("reviewModal");
  modal.style.display = "flex";

  try {
    const docRef = doc(db, "revisiones", articleId);
    const snap   = await getDoc(docRef);
    const data   = snap.data();

    document.getElementById("modalTitle").textContent = "Revisión: " + (data.articleTitle || data.name);
    document.getElementById("modalArticleInfo").innerHTML = `
      <strong>${data.articleTitle || data.name}</strong>
      <span>Autor: ${data.authorName || "—"} &nbsp;·&nbsp; Enviado: ${new Date(data.date).toLocaleDateString("es-MX")}</span>
    `;

    const prevReview = data.reviews?.find(r => r.latest);
    if (prevReview) {
      document.getElementById("reviewComments").value     = prevReview.comments     || "";
      document.getElementById("reviewConfidential").value = prevReview.confidential || "";
      const radio = document.querySelector(`input[name="reviewDecision"][value="${prevReview.decision}"]`);
      if (radio) radio.checked = true;
    } else {
      document.getElementById("reviewComments").value     = "";
      document.getElementById("reviewConfidential").value = "";
      document.querySelectorAll('input[name="reviewDecision"]').forEach(r => r.checked = false);
    }
  } catch (err) {
    console.error(err);
  }
};

window.closeReviewModal = function() {
  document.getElementById("reviewModal").style.display = "none";
  currentArticleId = null;
};

window.submitReview = async function() {
  const decision     = document.querySelector('input[name="reviewDecision"]:checked')?.value;
  const comments     = document.getElementById("reviewComments").value.trim();
  const confidential = document.getElementById("reviewConfidential").value.trim();

  if (!decision) { alert("Por favor selecciona una decisión."); return; }
  if (!comments) { alert("Por favor escribe tus comentarios."); return; }

  const btn = document.getElementById("submitReviewBtn");
  btn.disabled = true;
  btn.querySelector(".btn-text").style.display   = "none";
  btn.querySelector(".btn-loader").style.display = "inline";

  try {
    const docRef = doc(db, "revisiones", currentArticleId);
    const snap   = await getDoc(docRef);
    const data   = snap.data();

    const reviews = (data.reviews || []).map(r => ({ ...r, latest: false }));
    reviews.push({ decision, comments, confidential, date: new Date().toISOString(), latest: true });

    await updateDoc(docRef, { reviews, status: "En Revisión" });

    closeReviewModal();
    renderReviewerPanel();
    alert("Revisión enviada correctamente.");
  } catch (err) {
    alert("Error al enviar: " + err.message);
  } finally {
    btn.disabled = false;
    btn.querySelector(".btn-text").style.display   = "inline";
    btn.querySelector(".btn-loader").style.display = "none";
  }
};

// ─── EDITOR PANEL ─────────────────────────────────────────────────────────────
window.renderEditorPanel = async function() {
  const listEl = document.getElementById("editorArticleList");
  listEl.innerHTML = '<p class="empty-msg">Cargando...</p>';

  try {
    const articles = await getAllArticles();

    document.getElementById("statTotal").textContent    = articles.length;
    document.getElementById("statPending").textContent  = articles.filter(a => a.status === "Enviado").length;
    document.getElementById("statInReview").textContent = articles.filter(a => a.status === "En Revisión").length;
    document.getElementById("statDecided").textContent  = articles.filter(a => ["Aceptado","Rechazado"].includes(a.status)).length;

    if (!articles.length) {
      listEl.innerHTML = '<p class="empty-msg">No hay artículos aún.</p>';
      return;
    }

    listEl.innerHTML = articles.map(a => {
      const reviewersHtml = a.reviewers?.length
        ? `<div class="reviewer-chips">${a.reviewers.map(r => `<span class="reviewer-chip">👤 ${r.name}</span>`).join("")}</div>`
        : `<span style="font-size:12px;color:var(--muted)">Sin revisores asignados</span>`;

      const reviewsHtml = a.reviews?.length
        ? `<span>💬 ${a.reviews.length} revisión(es) recibida(s)</span>`
        : "";

      const safeTitle = (a.articleTitle || a.name).replace(/`/g, "'").replace(/"/g, '&quot;');

      return `
        <div class="editor-article-row">
          <div>
            <div class="editor-row-title">${a.articleTitle || a.name}</div>
            <div class="editor-row-meta">
              <span>✍ ${a.authorName || "—"}</span>
              <span>📅 ${new Date(a.date).toLocaleDateString("es-MX")}</span>
              ${statusBadge(a.status)}
              ${reviewsHtml}
            </div>
            ${reviewersHtml}
          </div>
          <div class="editor-row-actions">
            ${a.pdfUrl
              ? `<button class="btn-ghost btn-sm" onclick="openPdfViewer('${a.pdfUrl}')">PDF ↗</button>`
              : ""}
            <button class="btn-ghost btn-sm" onclick="openAssignModal('${a.id}', \`${safeTitle}\`)">
              + Revisor
            </button>
            ${a.reviews?.length
              ? `<button class="btn-ghost btn-sm" onclick="viewReviews('${a.id}')">Ver revisiones</button>`
              : ""}
            ${!["Aceptado","Rechazado"].includes(a.status)
              ? `<button class="btn-primary btn-sm" onclick="openFinalModal('${a.id}', \`${safeTitle}\`)">Decidir</button>`
              : ""}
          </div>
        </div>
      `;
    }).join("");
  } catch (err) {
    listEl.innerHTML = '<p class="empty-msg">Error al cargar.</p>';
    console.error(err);
  }
};

// ─── Assign reviewer modal ────────────────────────────────────────────────────
window.openAssignModal = function(articleId, title) {
  currentArticleId = articleId;
  document.getElementById("assignArticleName").textContent = title;
  document.getElementById("reviewerEmail").value = "";
  document.getElementById("reviewerName").value  = "";

  const d = new Date();
  d.setDate(d.getDate() + 21);
  document.getElementById("reviewDeadline").value = d.toISOString().split("T")[0];

  document.getElementById("assignModal").style.display = "flex";
};

window.closeAssignModal = function() {
  document.getElementById("assignModal").style.display = "none";
  currentArticleId = null;
};

window.assignReviewer = async function() {
  const name     = document.getElementById("reviewerName").value.trim();
  const email    = document.getElementById("reviewerEmail").value.trim();
  const deadline = document.getElementById("reviewDeadline").value;

  if (!name || !email) { alert("Completa el nombre y email del revisor."); return; }

  try {
    const docRef = doc(db, "revisiones", currentArticleId);
    const snap   = await getDoc(docRef);
    const data   = snap.data();

    const reviewers = data.reviewers || [];
    reviewers.push({ name, email, deadline, assignedAt: new Date().toISOString() });

    await updateDoc(docRef, { reviewers, status: "En Revisión" });

    closeAssignModal();
    renderEditorPanel();
    alert(`Revisor ${name} asignado correctamente.`);
  } catch (err) {
    alert("Error al asignar: " + err.message);
  }
};

// ─── Final decision modal ─────────────────────────────────────────────────────
window.openFinalModal = function(articleId, title) {
  currentArticleId = articleId;
  document.getElementById("finalArticleName").textContent = title;
  document.getElementById("finalNote").value = "";
  document.querySelectorAll('input[name="finalDecision"]').forEach(r => r.checked = false);
  document.getElementById("finalDecisionModal").style.display = "flex";
};

window.closeFinalModal = function() {
  document.getElementById("finalDecisionModal").style.display = "none";
  currentArticleId = null;
};

window.saveFinalDecision = async function() {
  const decision = document.querySelector('input[name="finalDecision"]:checked')?.value;
  const note     = document.getElementById("finalNote").value.trim();

  if (!decision) { alert("Selecciona una decisión."); return; }

  try {
    const docRef = doc(db, "revisiones", currentArticleId);
    await updateDoc(docRef, {
      status:     decision,
      editorNote: note,
      decidedAt:  new Date().toISOString()
    });
    closeFinalModal();
    renderEditorPanel();
    alert(`Decisión "${decision}" guardada correctamente.`);
  } catch (err) {
    alert("Error: " + err.message);
  }
};

// ─── View reviews (editor) ────────────────────────────────────────────────────
window.viewReviews = async function(articleId) {
  try {
    const snap = await getDoc(doc(db, "revisiones", articleId));
    const data = snap.data();
    const revs = data.reviews || [];

    if (!revs.length) { alert("No hay revisiones aún."); return; }

    const text = revs.map((r, i) => {
      const dm = { accept: "Aceptar", minor: "Rev. Menor", major: "Rev. Mayor", reject: "Rechazar" };
      return `── Revisión ${i+1} ──\nDecisión: ${dm[r.decision] || r.decision}\nComentarios: ${r.comments}\nFecha: ${new Date(r.date).toLocaleString("es-MX")}`;
    }).join("\n\n");

    alert(text);
  } catch (err) {
    alert("Error al cargar revisiones.");
  }
};

// ─── Form submit ──────────────────────────────────────────────────────────────
document.getElementById("uploadForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!selectedFile) { showMessage("Por favor, selecciona un PDF primero.", "error"); return; }

  setLoading(true);
  setCancelVisible(true);

  const record = {
    name:         selectedFile.name,
    authorName:   document.getElementById("authorName").value.trim(),
    articleTitle: document.getElementById("articleTitle").value.trim() || selectedFile.name,
    comment:      commentInput.value.trim(),
    date:         new Date().toISOString(),
    pdfUrl:       null,
    status:       "Pendiente"
  };

  if (navigator.onLine) {
    try {
      record.pdfUrl = await uploadToCloudinary(selectedFile);
      await saveToFirestore({ ...record, status: "Enviado" });
      showMessage("¡Artículo enviado con éxito!", "success");
      await renderHistory();
    } catch (err) {
      if (err.name === "AbortError") {
        showMessage("Subida cancelada.", "offline");
      } else {
        console.error(err);
        showMessage("Error al subir: " + err.message, "error");
      }
    }
  } else {
    try {
      record.pdfBase64 = await fileToBase64(selectedFile);
      await saveToIndexedDB(record);
      showMessage("Sin conexión — el artículo se enviará cuando vuelva el internet.", "offline");
      await renderPending();
    } catch (err) {
      showMessage("No se pudo guardar localmente: " + err.message, "error");
    }
  }

  setLoading(false);
  setCancelVisible(false);
  uploadController = null;
  updateUI(null);
  commentInput.value = "";
  fileInput.value    = "";
  document.getElementById("authorName").value   = "";
  document.getElementById("articleTitle").value = "";
};

// Cancelar subida
window.cancelUpload = function() {
  if (uploadController) {
    uploadController.abort();
    uploadController = null;
  }
};

// ─── Sincronización ───────────────────────────────────────────────────────────
async function syncPending() {
  const items = await getAllPending();
  if (!items.length) return;

  let synced = 0;
  for (const item of items) {
    try {
      let pdfUrl = item.pdfUrl;
      if (!pdfUrl && item.pdfBase64) {
        const blob = base64ToBlob(item.pdfBase64, "application/pdf");
        const file = new File([blob], item.name, { type: "application/pdf" });
        pdfUrl = await uploadToCloudinary(file);
      }
      await saveToFirestore({ ...item, pdfUrl });
      await deleteFromIndexedDB(item.localId);
      synced++;
    } catch (err) {
      console.warn("No se pudo sincronizar:", item.name, err);
    }
  }

  if (synced > 0) {
    showMessage(`${synced} revisión(es) sincronizada(s) con éxito.`, "success");
    await renderPending();
    await renderHistory();
  }
}

window.triggerSync = async () => {
  syncBtn.textContent = "↻ Sincronizando...";
  syncBtn.disabled    = true;
  await syncPending();
  syncBtn.textContent = "↻ Sincronizar";
  syncBtn.disabled    = false;
};

// ─── base64 helpers ───────────────────────────────────────────────────────────
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function base64ToBlob(base64, mime) {
  const bytes = atob(base64);
  const arr   = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

// ─── Drag & drop / file select ────────────────────────────────────────────────
dropZone.onclick     = () => fileInput.click();
dropZone.ondragover  = (e) => { e.preventDefault(); dropZone.classList.add("dragover"); };
dropZone.ondragleave = ()  => dropZone.classList.remove("dragover");

dropZone.ondrop = (e) => {
  e.preventDefault();
  dropZone.classList.remove("dragover");
  const file = e.dataTransfer.files[0];
  const err  = validateFile(file);
  err ? (showMessage(err, "error"), updateUI(null)) : updateUI(file);
};

fileInput.onchange = () => {
  const file = fileInput.files[0];
  const err  = validateFile(file);
  err ? (showMessage(err, "error"), updateUI(null)) : updateUI(file);
};

// ─── Network events ───────────────────────────────────────────────────────────
window.addEventListener("online",  () => { updateStatusBar(); syncPending(); });
window.addEventListener("offline", () => { updateStatusBar(); });

// ─── Service Worker ───────────────────────────────────────────────────────────
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js")
      .then(reg => console.log("SW registrado:", reg.scope))
      .catch(err => console.error("SW error:", err));
  });
}

// ─── Init ─────────────────────────────────────────────────────────────────────
updateStatusBar();
renderPending();
renderHistory();