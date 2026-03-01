// ─── script.js — Offline-First con IndexedDB + Cloudinary + Firebase ──────────
import { initializeApp }             from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore, collection,
         addDoc, getDocs, orderBy,
         query }                     from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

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
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "localId", autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

async function saveToIndexedDB(record) {
  const db    = await openDB();
  const tx    = db.transaction(STORE_NAME, "readwrite");
  const store = tx.objectStore(STORE_NAME);
  return new Promise((resolve, reject) => {
    const req = store.add(record);
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

async function getAllPending() {
  const db    = await openDB();
  const tx    = db.transaction(STORE_NAME, "readonly");
  const store = tx.objectStore(STORE_NAME);
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

async function deleteFromIndexedDB(localId) {
  const db    = await openDB();
  const tx    = db.transaction(STORE_NAME, "readwrite");
  const store = tx.objectStore(STORE_NAME);
  return new Promise((resolve, reject) => {
    const req = store.delete(localId);
    req.onsuccess = () => resolve();
    req.onerror   = () => reject(req.error);
  });
}

// ─── Cloudinary upload ────────────────────────────────────────────────────────
async function uploadToCloudinary(file) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("upload_preset", CLOUDINARY_PRESET);

  const res  = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD}/upload`, {
    method: "POST",
    body: formData
  });
  if (!res.ok) throw new Error("Error al subir a Cloudinary");
  const data = await res.json();
  return data.secure_url;
}

// ─── Firestore save ───────────────────────────────────────────────────────────
async function saveToFirestore(record) {
  await addDoc(collection(db, "revisiones"), {
    name:    record.name,
    comment: record.comment,
    date:    record.date,
    pdfUrl:  record.pdfUrl,
    status:  "Enviado"
  });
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

let selectedFile = null;

// ─── UI helpers ───────────────────────────────────────────────────────────────
function validateFile(file) {
  if (!file)                           return "Selecciona un archivo.";
  if (file.type !== "application/pdf") return "Solo se admiten archivos PDF.";
  if (file.size > MAX_SIZE_BYTES)      return "El archivo es demasiado grande (máx 10 MB).";
  return null;
}

function updateUI(file) {
  selectedFile = file;
  fileInfo.innerHTML = file ? `<strong>Seleccionado:</strong> ${file.name}` : "";
  if (file) messageDiv.style.display = "none";
}

function showMessage(msg, type) {
  messageDiv.className     = `message ${type}`;
  messageDiv.textContent   = type === "success" ? `✓ ${msg}` : type === "offline" ? `📶 ${msg}` : `✕ ${msg}`;
  messageDiv.style.display = "block";
}

function setLoading(loading) {
  submitBtn.disabled                                    = loading;
  submitBtn.querySelector(".btn-text").style.display   = loading ? "none"  : "inline";
  submitBtn.querySelector(".btn-loader").style.display = loading ? "inline": "none";
}

// ─── Status bar ───────────────────────────────────────────────────────────────
function updateStatusBar() {
  const online = navigator.onLine;
  statusDot.className  = "status-dot " + (online ? "online" : "offline");
  statusText.textContent = online ? "Conectado — sincronización activa" : "Sin conexión — modo offline";
  syncBtn.style.display  = online ? "block" : "none";
}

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
      <span class="pending-name">📄 ${item.name}</span>
      <span class="pending-date">${new Date(item.date).toLocaleString("es-MX")}</span>
      <span class="pending-badge">PENDIENTE</span>
    </li>
  `).join("");
}

// ─── History panel ────────────────────────────────────────────────────────────
async function renderHistory() {
  try {
    const q      = query(collection(db, "revisiones"), orderBy("date", "desc"));
    const snap   = await getDocs(q);
    if (snap.empty) { historyList.innerHTML = '<p class="empty-msg">No hay revisiones aún.</p>'; return; }
    historyList.innerHTML = snap.docs.map(doc => {
      const d = doc.data();
      return `
        <div class="history-item">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <span class="h-name">📄 ${d.name}</span>
            <span class="h-badge">${d.status}</span>
          </div>
          ${d.comment ? `<p class="h-comment">${d.comment}</p>` : ""}
          <div class="h-meta">
            <span>🕐 ${new Date(d.date).toLocaleString("es-MX")}</span>
            ${d.pdfUrl ? `<a class="h-link" href="${d.pdfUrl}" target="_blank">Ver PDF ↗</a>` : ""}
          </div>
        </div>
      `;
    }).join("");
  } catch (err) {
    historyList.innerHTML = '<p class="empty-msg">Sin conexión — historial no disponible.</p>';
  }
}

// ─── Sincronización: subir pendientes de IndexedDB a la nube ─────────────────
async function syncPending() {
  const items = await getAllPending();
  if (items.length === 0) return;

  let synced = 0;
  for (const item of items) {
    try {
      // Los registros offline no tienen pdfUrl todavía (se guardó sin subir)
      // Si tiene pdfBase64, subirlo ahora; si ya tiene pdfUrl, solo guardar en Firestore
      let pdfUrl = item.pdfUrl;

      if (!pdfUrl && item.pdfBase64) {
        // Reconstruir File desde base64 guardado
        const blob = base64ToBlob(item.pdfBase64, "application/pdf");
        const file = new File([blob], item.name, { type: "application/pdf" });
        pdfUrl     = await uploadToCloudinary(file);
      }

      await saveToFirestore({ ...item, pdfUrl });
      await deleteFromIndexedDB(item.localId);
      synced++;
    } catch (err) {
      console.warn("No se pudo sincronizar:", item.name, err);
    }
  }

  if (synced > 0) {
    showMessage(`✓ ${synced} revisión(es) sincronizada(s) con éxito.`, "success");
    await renderPending();
    await renderHistory();
  }
}

// ─── Helpers base64 ───────────────────────────────────────────────────────────
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function base64ToBlob(base64, mime) {
  const bytes  = atob(base64);
  const arr    = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

// ─── Drag & drop / file select ────────────────────────────────────────────────
dropZone.onclick     = () => fileInput.click();
dropZone.ondragover  = (e) => { e.preventDefault(); dropZone.classList.add("dragover"); };
dropZone.ondragleave = ()  => dropZone.classList.remove("dragover");

dropZone.ondrop = (e) => {
  e.preventDefault(); dropZone.classList.remove("dragover");
  const file = e.dataTransfer.files[0];
  const err  = validateFile(file);
  err ? (showMessage(err, "error"), updateUI(null)) : updateUI(file);
};

fileInput.onchange = () => {
  const file = fileInput.files[0];
  const err  = validateFile(file);
  err ? (showMessage(err, "error"), updateUI(null)) : updateUI(file);
};

// ─── Form submit ──────────────────────────────────────────────────────────────
document.getElementById("uploadForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!selectedFile) { showMessage("Por favor, selecciona un PDF primero.", "error"); return; }

  setLoading(true);

  const record = {
    name:    selectedFile.name,
    comment: commentInput.value.trim(),
    date:    new Date().toISOString(),
    pdfUrl:  null,
    status:  "Pendiente"
  };

  if (navigator.onLine) {
    // ── ONLINE: subir directo ─────────────────────────────────
    try {
      record.pdfUrl = await uploadToCloudinary(selectedFile);
      await saveToFirestore({ ...record, status: "Enviado" });
      showMessage("¡Archivo y comentario subidos con éxito!", "success");
      await renderHistory();
    } catch (err) {
      console.error(err);
      showMessage("Error al subir: " + err.message, "error");
    }
  } else {
    // ── OFFLINE: guardar en IndexedDB con el PDF en base64 ────
    try {
      record.pdfBase64 = await fileToBase64(selectedFile);
      await saveToIndexedDB(record);
      showMessage("Sin conexión — la revisión se enviará cuando vuelva el internet.", "offline");
      await renderPending();
    } catch (err) {
      showMessage("No se pudo guardar localmente: " + err.message, "error");
    }
  }

  setLoading(false);
  updateUI(null);
  commentInput.value = "";
  fileInput.value    = "";
};

// ─── Eventos de red ───────────────────────────────────────────────────────────
window.addEventListener("online",  () => { updateStatusBar(); syncPending(); });
window.addEventListener("offline", () => { updateStatusBar(); });

// ─── Exponer syncBtn ──────────────────────────────────────────────────────────
window.triggerSync = async () => {
  syncBtn.textContent = "↻ Sincronizando...";
  syncBtn.disabled    = true;
  await syncPending();
  syncBtn.textContent = "↻ Sincronizar";
  syncBtn.disabled    = false;
};

// ─── Init ─────────────────────────────────────────────────────────────────────
updateStatusBar();
renderPending();
renderHistory();