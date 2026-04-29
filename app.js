const DB_NAME = "halo-notes-db";
const DB_VERSION = 2;
const NOTES_STORE = "notes";
const USERS_STORE = "users";
const SESSION_KEY = "halo-notes-session";

const state = {
  db: null,
  notes: [],
  activeNoteId: null,
  currentUser: null,
  searchQuery: "",
  saveTimer: null,
  isDirty: false,
};

const els = {
  authShell: document.querySelector("#authShell"),
  appShell: document.querySelector("#appShell"),
  loginTab: document.querySelector("#loginTab"),
  registerTab: document.querySelector("#registerTab"),
  authStatus: document.querySelector("#authStatus"),
  loginForm: document.querySelector("#loginForm"),
  registerForm: document.querySelector("#registerForm"),
  loginIdentifier: document.querySelector("#loginIdentifier"),
  loginPassword: document.querySelector("#loginPassword"),
  registerDisplayName: document.querySelector("#registerDisplayName"),
  registerIdentifier: document.querySelector("#registerIdentifier"),
  registerPassword: document.querySelector("#registerPassword"),
  registerPasswordConfirm: document.querySelector("#registerPasswordConfirm"),
  copyCredentialsBtn: document.querySelector("#copyCredentialsBtn"),
  currentUserName: document.querySelector("#currentUserName"),
  currentUserId: document.querySelector("#currentUserId"),
  logoutBtn: document.querySelector("#logoutBtn"),
  workspaceLead: document.querySelector("#workspaceLead"),
  notesList: document.querySelector("#notesList"),
  noteCountBadge: document.querySelector("#noteCountBadge"),
  newNoteBtn: document.querySelector("#newNoteBtn"),
  exportBtn: document.querySelector("#exportBtn"),
  importInput: document.querySelector("#importInput"),
  searchInput: document.querySelector("#searchInput"),
  noteTitle: document.querySelector("#noteTitle"),
  editor: document.querySelector("#editor"),
  blockStyleSelect: document.querySelector("#blockStyleSelect"),
  pinBtn: document.querySelector("#pinBtn"),
  duplicateBtn: document.querySelector("#duplicateBtn"),
  deleteBtn: document.querySelector("#deleteBtn"),
  wordCount: document.querySelector("#wordCount"),
  characterCount: document.querySelector("#characterCount"),
  saveStatus: document.querySelector("#saveStatus"),
  activeNoteDate: document.querySelector("#activeNoteDate"),
  activeNoteTag: document.querySelector("#activeNoteTag"),
  storageSummary: document.querySelector("#storageSummary"),
  storageMeta: document.querySelector("#storageMeta"),
  storageFill: document.querySelector("#storageFill"),
  persistStatus: document.querySelector("#persistStatus"),
  readingTime: document.querySelector("#readingTime"),
  noteCardTemplate: document.querySelector("#noteCardTemplate"),
};

document.addEventListener("DOMContentLoaded", init);

async function init() {
  bindUI();
  resetRegisterFields();

  try {
    await openDatabase();
    await restoreSession();
    await requestPersistentStorage();
    await updateStorageDisplay();

    if ("serviceWorker" in navigator) {
      try {
        await navigator.serviceWorker.register("./sw.js");
      } catch (error) {
        console.warn("Service worker registration failed:", error);
      }
    }
  } catch (error) {
    console.error(error);
    setAuthStatus(
      "Le stockage local n’a pas pu s’initialiser. Essaie dans un navigateur moderne avec IndexedDB activée.",
      "error"
    );
    els.persistStatus.textContent = "Initialisation du stockage impossible.";
    showAuth("register");
  }
}

function bindUI() {
  [els.loginTab, els.registerTab].forEach((button) => {
    button.addEventListener("click", () => switchAuthMode(button.dataset.authTarget));
  });

  els.loginForm.addEventListener("submit", handleLogin);
  els.registerForm.addEventListener("submit", handleRegister);

  els.copyCredentialsBtn.addEventListener("click", copyCredentials);
  els.logoutBtn.addEventListener("click", handleLogout);

  els.newNoteBtn.addEventListener("click", async () => {
    await savePendingDraft();
    await createNote();
  });

  els.exportBtn.addEventListener("click", async () => {
    await savePendingDraft();
    exportNotes();
  });

  els.importInput.addEventListener("change", importNotes);
  els.searchInput.addEventListener("input", (event) => {
    state.searchQuery = event.target.value.trim().toLowerCase();
    renderNotesList();
  });

  els.noteTitle.addEventListener("input", scheduleSave);
  els.editor.addEventListener("input", () => {
    state.isDirty = true;
    updateEditorMetrics();
    scheduleSave();
  });

  els.pinBtn.addEventListener("click", togglePin);
  els.duplicateBtn.addEventListener("click", duplicateActiveNote);
  els.deleteBtn.addEventListener("click", deleteActiveNote);

  document.querySelectorAll(".tool-btn").forEach((button) => {
    button.addEventListener("click", () => runCommand(button.dataset.command));
  });

  els.blockStyleSelect.addEventListener("change", (event) => {
    if (!state.currentUser) {
      return;
    }
    focusEditor();
    document.execCommand("formatBlock", false, `<${event.target.value}>`);
    scheduleSave();
  });

  document.addEventListener("selectionchange", syncToolbarState);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      void savePendingDraft();
    }
  });
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      state.db = request.result;
      resolve(state.db);
    };

    request.onupgradeneeded = () => {
      const db = request.result;

      let notesStore;
      if (!db.objectStoreNames.contains(NOTES_STORE)) {
        notesStore = db.createObjectStore(NOTES_STORE, { keyPath: "id" });
      } else {
        notesStore = request.transaction.objectStore(NOTES_STORE);
      }

      if (!notesStore.indexNames.contains("updatedAt")) {
        notesStore.createIndex("updatedAt", "updatedAt");
      }

      if (!notesStore.indexNames.contains("ownerId")) {
        notesStore.createIndex("ownerId", "ownerId");
      }

      let usersStore;
      if (!db.objectStoreNames.contains(USERS_STORE)) {
        usersStore = db.createObjectStore(USERS_STORE, { keyPath: "id" });
      } else {
        usersStore = request.transaction.objectStore(USERS_STORE);
      }

      if (!usersStore.indexNames.contains("identifierLower")) {
        usersStore.createIndex("identifierLower", "identifierLower", { unique: true });
      }
    };
  });
}

async function restoreSession() {
  const sessionUserId = localStorage.getItem(SESSION_KEY);
  if (!sessionUserId) {
    showAuth("register");
    return;
  }

  const user = await getUserById(sessionUserId);
  if (!user) {
    localStorage.removeItem(SESSION_KEY);
    showAuth("register");
    return;
  }

  await activateUser(user);
}

async function activateUser(user) {
  state.currentUser = user;
  state.activeNoteId = null;
  state.searchQuery = "";
  els.searchInput.value = "";
  localStorage.setItem(SESSION_KEY, user.id);
  renderCurrentUser();
  await ensureUserWorkspace(user);
  await loadNotes();
  await updateStorageDisplay();
  els.authShell.classList.add("is-hidden");
  els.appShell.classList.remove("is-hidden");
  clearAuthStatus();
}

function showAuth(mode = "login") {
  window.clearTimeout(state.saveTimer);
  state.saveTimer = null;
  state.currentUser = null;
  state.notes = [];
  state.activeNoteId = null;
  state.searchQuery = "";
  state.isDirty = false;
  els.searchInput.value = "";
  els.appShell.classList.add("is-hidden");
  els.authShell.classList.remove("is-hidden");
  switchAuthMode(mode);
  renderCurrentUser();
  renderNotesList();
  renderActiveNote();
}

function switchAuthMode(mode) {
  const isLogin = mode === "login";
  els.loginTab.classList.toggle("active", isLogin);
  els.registerTab.classList.toggle("active", !isLogin);
  els.loginForm.classList.toggle("is-hidden", !isLogin);
  els.registerForm.classList.toggle("is-hidden", isLogin);
}

async function handleRegister(event) {
  event.preventDefault();

  const displayName = els.registerDisplayName.value.trim() || "Utilisateur";
  const identifier = normalizeIdentifier(els.registerIdentifier.value);
  const password = els.registerPassword.value.trim();

  if (identifier.length < 4) {
    setAuthStatus("Choisis un identifiant d’au moins 4 caractères", "error");
    return;
  }

  if (password.length < 8) {
    setAuthStatus("Le mot de passe doit contenir au moins 8 caractères", "error");
    return;
  }

  if (password !== els.registerPasswordConfirm.value.trim()) {
    setAuthStatus("Les mots de passe ne correspondent pas", "error");
    return;
  }

  const existingUser = await getUserByIdentifier(identifier);
  if (existingUser) {
    setAuthStatus("Cet identifiant existe déjà. Choisis-en un autre.", "error");
    return;
  }

  const now = new Date().toISOString();
  const user = {
    id: crypto.randomUUID(),
    displayName,
    identifier,
    identifierLower: identifier.toLowerCase(),
    passwordHash: await hashPassword(password),
    createdAt: now,
    updatedAt: now,
  };

  const allUsers = await getAllUsersFromDb();
  await saveUserToDb(user);

  if (!allUsers.length) {
    await migrateOrphanNotesToUser(user.id);
  }

  els.loginIdentifier.value = user.identifier;
  els.loginPassword.value = password;
  resetRegisterFields();
  await activateUser(user);
}

async function handleLogin(event) {
  event.preventDefault();

  const identifier = normalizeIdentifier(els.loginIdentifier.value);
  const password = els.loginPassword.value.trim();

  if (!identifier || !password) {
    setAuthStatus("Entre ton identifiant et ton mot de passe", "error");
    return;
  }

  const user = await getUserByIdentifier(identifier);
  if (!user) {
    setAuthStatus("Aucun compte ne correspond à cet identifiant", "error");
    return;
  }

  const passwordHash = await hashPassword(password);
  if (passwordHash !== user.passwordHash) {
    setAuthStatus("Mot de passe incorrect", "error");
    return;
  }

  els.loginForm.reset();
  await activateUser(user);
}

async function handleLogout() {
  await savePendingDraft();
  localStorage.removeItem(SESSION_KEY);
  els.loginPassword.value = "";
  setAuthStatus("Déconnecté. Tu peux te reconnecter ou créer un autre compte.", "success");
  showAuth("login");
}

function renderCurrentUser() {
  if (!state.currentUser) {
    els.currentUserName.textContent = "Utilisateur";
    els.currentUserId.textContent = "Aucun identifiant actif";
    els.workspaceLead.textContent =
      "Chaque utilisateur retrouve uniquement ses propres notes";
    return;
  }

  els.currentUserName.textContent = state.currentUser.displayName;
  els.currentUserId.textContent = `Identifiant: ${state.currentUser.identifier}`;
  els.workspaceLead.textContent = `Espace personnel de ${state.currentUser.displayName}`;
}

async function ensureUserWorkspace(user) {
  const existingNotes = await getNotesForUser(user.id);
  if (existingNotes.length) {
    return;
  }

  const adoptedCount = await migrateOrphanNotesToUser(user.id);
  if (adoptedCount > 0) {
    return;
  }

  await saveNoteToDb(createStarterNote(user));
}

function createStarterNote(user) {
  const now = new Date().toISOString();
  const content = sanitizeHtml(`
    <h1>Bienvenue ${escapeHtml(user.displayName)}</h1>
    <p>Ton espace personnel est prêt.</p>
    <ul>
      <li>Ton identifiant personnel est <strong>${escapeHtml(user.identifier)}</strong></li>
      <li>Chaque note créée ici reste rattachée à ton compte</li>
      <li>Tu peux exporter ou importer tes notes à tout moment</li>
    </ul>
  `);

  return {
    id: crypto.randomUUID(),
    ownerId: user.id,
    title: "Bienvenue",
    content,
    plainText: htmlToPlainText(content),
    createdAt: now,
    updatedAt: now,
    pinned: true,
  };
}

async function migrateOrphanNotesToUser(userId) {
  const allNotes = await getAllNotesFromDb();
  const orphanNotes = allNotes.filter((note) => !note.ownerId);

  for (const note of orphanNotes) {
    await saveNoteToDb({ ...note, ownerId: userId });
  }

  return orphanNotes.length;
}

async function loadNotes() {
  if (!state.currentUser) {
    return;
  }

  state.notes = sortNotes(await getNotesForUser(state.currentUser.id));

  const activeStillExists = state.notes.some((note) => note.id === state.activeNoteId);
  if (!activeStillExists) {
    state.activeNoteId = state.notes[0]?.id ?? null;
  }

  renderNotesList();
  renderActiveNote();
}

function getAllUsersFromDb() {
  return new Promise((resolve, reject) => {
    const transaction = state.db.transaction(USERS_STORE, "readonly");
    const store = transaction.objectStore(USERS_STORE);
    const request = store.getAll();

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result || []);
  });
}

function getUserById(userId) {
  return new Promise((resolve, reject) => {
    const transaction = state.db.transaction(USERS_STORE, "readonly");
    const store = transaction.objectStore(USERS_STORE);
    const request = store.get(userId);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result || null);
  });
}

function getUserByIdentifier(identifier) {
  return new Promise((resolve, reject) => {
    const transaction = state.db.transaction(USERS_STORE, "readonly");
    const store = transaction.objectStore(USERS_STORE);
    const index = store.index("identifierLower");
    const request = index.get(identifier.toLowerCase());

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result || null);
  });
}

function saveUserToDb(user) {
  return new Promise((resolve, reject) => {
    const transaction = state.db.transaction(USERS_STORE, "readwrite");
    const store = transaction.objectStore(USERS_STORE);
    const request = store.put(user);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(user);
  });
}

function getAllNotesFromDb() {
  return new Promise((resolve, reject) => {
    const transaction = state.db.transaction(NOTES_STORE, "readonly");
    const store = transaction.objectStore(NOTES_STORE);
    const request = store.getAll();

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result || []);
  });
}

function getNotesForUser(userId) {
  return new Promise((resolve, reject) => {
    const transaction = state.db.transaction(NOTES_STORE, "readonly");
    const store = transaction.objectStore(NOTES_STORE);

    if (!store.indexNames.contains("ownerId")) {
      const fallback = store.getAll();
      fallback.onerror = () => reject(fallback.error);
      fallback.onsuccess = () => {
        resolve((fallback.result || []).filter((note) => note.ownerId === userId));
      };
      return;
    }

    const index = store.index("ownerId");
    const request = index.getAll(IDBKeyRange.only(userId));

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result || []);
  });
}

function saveNoteToDb(note) {
  return new Promise((resolve, reject) => {
    const transaction = state.db.transaction(NOTES_STORE, "readwrite");
    const store = transaction.objectStore(NOTES_STORE);
    const request = store.put(note);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(note);
  });
}

function deleteNoteFromDb(noteId) {
  return new Promise((resolve, reject) => {
    const transaction = state.db.transaction(NOTES_STORE, "readwrite");
    const store = transaction.objectStore(NOTES_STORE);
    const request = store.delete(noteId);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
}

function sortNotes(notes) {
  return [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) {
      return Number(b.pinned) - Number(a.pinned);
    }
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

function getActiveNote() {
  return state.notes.find((note) => note.id === state.activeNoteId) || null;
}

function renderNotesList() {
  els.noteCountBadge.textContent = state.currentUser ? String(getFilteredNotes().length) : "0";
  els.notesList.innerHTML = "";

  if (!state.currentUser) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "Connecte-toi pour voir tes notes.";
    els.notesList.append(empty);
    return;
  }

  const filtered = getFilteredNotes();
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "Aucune note ne correspond à ta recherche.";
    els.notesList.append(empty);
    return;
  }

  filtered.forEach((note) => {
    const fragment = els.noteCardTemplate.content.cloneNode(true);
    const card = fragment.querySelector(".note-card");
    const title = fragment.querySelector(".note-card-title");
    const preview = fragment.querySelector(".note-card-preview");
    const date = fragment.querySelector(".note-card-date");
    const words = fragment.querySelector(".note-card-words");

    title.textContent = note.title || "Sans titre";
    preview.textContent = note.plainText || "Note vide";
    date.textContent = formatDate(note.updatedAt);
    words.textContent = `${countWords(note.plainText)} mots`;

    card.classList.toggle("active", note.id === state.activeNoteId);
    card.classList.toggle("pinned", Boolean(note.pinned));
    card.addEventListener("click", async () => {
      await savePendingDraft();
      state.activeNoteId = note.id;
      renderNotesList();
      renderActiveNote();
    });

    els.notesList.append(fragment);
  });
}

function getFilteredNotes() {
  return state.notes.filter((note) => {
    if (!state.searchQuery) {
      return true;
    }

    return [note.title, note.plainText]
      .join(" ")
      .toLowerCase()
      .includes(state.searchQuery);
  });
}

function renderActiveNote() {
  const note = getActiveNote();

  if (!state.currentUser || !note) {
    els.noteTitle.value = "";
    els.editor.innerHTML = "";
    els.activeNoteDate.textContent = "Aucune note sélectionnée";
    els.activeNoteTag.textContent = state.currentUser ? state.currentUser.identifier : "Compte requis";
    els.pinBtn.textContent = "Épingler";
    els.saveStatus.textContent = "Prêt";
    els.wordCount.textContent = "0";
    els.characterCount.textContent = "0";
    els.readingTime.textContent = "0 min de lecture";
    return;
  }

  els.noteTitle.value = note.title;
  els.editor.innerHTML = note.content;
  state.isDirty = false;
  updateActiveNoteMeta(note);
  updateEditorMetrics();
  syncToolbarState();
}

function updateActiveNoteMeta(note) {
  els.activeNoteDate.textContent = `Créée ${formatDate(note.createdAt)} | Modifiée ${formatDate(note.updatedAt)}`;
  els.activeNoteTag.textContent = note.pinned
    ? `Épinglée | ${state.currentUser.identifier}`
    : state.currentUser.identifier;
  els.pinBtn.textContent = note.pinned ? "Désépingler" : "Épingler";
}

function getDraftFromEditor() {
  const activeNote = getActiveNote();
  if (!activeNote || !state.currentUser) {
    return null;
  }

  const title = els.noteTitle.value.trim() || "Sans titre";
  const rawHtml = els.editor.innerHTML.trim();
  const safeHtml = sanitizeHtml(rawHtml || "<p></p>");
  const plainText = htmlToPlainText(safeHtml);
  const now = new Date().toISOString();

  return {
    ...activeNote,
    ownerId: state.currentUser.id,
    title,
    content: safeHtml,
    plainText,
    updatedAt: now,
  };
}

function scheduleSave() {
  if (!state.currentUser) {
    return;
  }

  state.isDirty = true;
  els.saveStatus.textContent = "Sauvegarde...";

  window.clearTimeout(state.saveTimer);
  state.saveTimer = window.setTimeout(async () => {
    const draft = getDraftFromEditor();
    if (!draft) {
      return;
    }

    await saveActiveDraft(draft);
  }, 320);
}

async function saveActiveDraft(draft) {
  await saveNoteToDb(draft);
  const index = state.notes.findIndex((note) => note.id === draft.id);

  if (index >= 0) {
    state.notes[index] = draft;
  } else {
    state.notes.unshift(draft);
  }

  state.notes = sortNotes(state.notes);
  state.activeNoteId = draft.id;
  state.isDirty = false;
  els.saveStatus.textContent = "Sauvegardée";
  renderNotesList();
  updateActiveNoteMeta(draft);
  await updateStorageDisplay();
}

async function createNote(seed = {}) {
  if (!state.currentUser) {
    return;
  }

  const now = new Date().toISOString();
  const safeContent = sanitizeHtml(seed.content || "<p></p>");
  const note = {
    id: crypto.randomUUID(),
    ownerId: state.currentUser.id,
    title: seed.title || "Nouvelle note",
    content: safeContent,
    plainText: htmlToPlainText(safeContent),
    createdAt: now,
    updatedAt: now,
    pinned: false,
  };

  await saveNoteToDb(note);
  state.notes = sortNotes([note, ...state.notes]);
  state.activeNoteId = note.id;
  renderNotesList();
  renderActiveNote();
  focusEditor();
  await updateStorageDisplay();
}

async function togglePin() {
  const draft = getDraftFromEditor();
  if (!draft) {
    return;
  }

  const updated = {
    ...draft,
    pinned: !draft.pinned,
    updatedAt: new Date().toISOString(),
  };

  await saveActiveDraft(updated);
}

async function duplicateActiveNote() {
  const draft = getDraftFromEditor();
  if (!draft) {
    return;
  }

  await createNote({
    title: `${draft.title} (copie)`,
    content: draft.content,
  });
}

async function deleteActiveNote() {
  const note = getActiveNote();
  if (!note) {
    return;
  }

  const confirmed = window.confirm(`Supprimer "${note.title}" ?`);
  if (!confirmed) {
    return;
  }

  await deleteNoteFromDb(note.id);
  state.notes = state.notes.filter((item) => item.id !== note.id);

  if (!state.notes.length) {
    await createNote({
      title: "Nouvelle note",
      content: "<p></p>",
    });
    return;
  }

  state.activeNoteId = state.notes[0].id;
  renderNotesList();
  renderActiveNote();
  await updateStorageDisplay();
}

function runCommand(command) {
  if (!state.currentUser) {
    return;
  }

  focusEditor();

  if (command === "createLink") {
    const url = window.prompt("URL du lien");
    if (!url) {
      return;
    }
    document.execCommand("createLink", false, url);
  } else {
    document.execCommand(command, false);
  }

  scheduleSave();
}

async function savePendingDraft() {
  const draft = getDraftFromEditor();
  if (!draft || !state.isDirty) {
    return;
  }

  window.clearTimeout(state.saveTimer);
  state.saveTimer = null;
  await saveActiveDraft(draft);
}

function focusEditor() {
  if (!state.currentUser) {
    return;
  }
  els.editor.focus();
}

function updateEditorMetrics() {
  const plainText = htmlToPlainText(els.editor.innerHTML);
  const words = countWords(plainText);
  const chars = plainText.replace(/\s+/g, "").length;
  const readingMinutes = Math.max(1, Math.ceil(words / 200));

  els.wordCount.textContent = String(words);
  els.characterCount.textContent = String(chars);
  els.readingTime.textContent = `${words ? readingMinutes : 0} min de lecture`;
}

async function requestPersistentStorage() {
  if (!navigator.storage?.persist) {
    els.persistStatus.textContent = "Persistance non supportee par ce navigateur.";
    return;
  }

  try {
    const persisted = await navigator.storage.persisted();
    if (persisted) {
      els.persistStatus.textContent =
        "Stockage persistant actif. Les comptes et les notes locales résistent mieux au nettoyage automatique.";
      return;
    }

    const granted = await navigator.storage.persist();
    els.persistStatus.textContent = granted
      ? "Stockage persistant activé. Les espaces personnels restent disponibles hors ligne."
      : "Persistance non accordée. Les espaces restent locaux selon les limites du navigateur.";
  } catch (error) {
    els.persistStatus.textContent = "Impossible de vérifier la persistance du stockage.";
  }
}

async function updateStorageDisplay() {
  if (!navigator.storage?.estimate) {
    els.storageSummary.textContent = "Stockage local actif";
    els.storageMeta.textContent = "Ce navigateur ne fournit pas le détail du quota.";
    return;
  }

  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    const usageMb = formatMegabytes(usage);
    const quotaGb = quota ? (quota / 1024 / 1024 / 1024).toFixed(2) : "?";
    const ratio = quota ? Math.min(100, Math.max(2, (usage / quota) * 100)) : 8;

    els.storageSummary.textContent = `${usageMb} utilisés sur ${quotaGb} Go détectés`;
    els.storageMeta.textContent =
      "Les comptes et les notes sont stockés en local via IndexedDB. La capacité réelle dépend du navigateur et de l’appareil.";
    els.storageFill.style.width = `${ratio}%`;
  } catch (error) {
    els.storageSummary.textContent = "Stockage local actif";
    els.storageMeta.textContent = "Impossible de lire le quota actuellement.";
  }
}

function exportNotes() {
  if (!state.currentUser) {
    return;
  }

  const payload = {
    app: "Halo Notes",
    version: 2,
    exportedAt: new Date().toISOString(),
    user: {
      displayName: state.currentUser.displayName,
      identifier: state.currentUser.identifier,
    },
    notes: state.notes.map(({ ownerId, ...note }) => note),
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `halo-notes-${state.currentUser.identifier}-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

async function importNotes(event) {
  if (!state.currentUser) {
    return;
  }

  await savePendingDraft();
  const file = event.target.files?.[0];
  if (!file) {
    return;
  }

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const notes = Array.isArray(parsed.notes) ? parsed.notes : [];

    for (const rawNote of notes) {
      const content = sanitizeHtml(rawNote.content || "<p></p>");
      const note = {
        id: crypto.randomUUID(),
        ownerId: state.currentUser.id,
        title: String(rawNote.title || "Sans titre").slice(0, 120),
        content,
        plainText: htmlToPlainText(content),
        createdAt: rawNote.createdAt || new Date().toISOString(),
        updatedAt: rawNote.updatedAt || new Date().toISOString(),
        pinned: Boolean(rawNote.pinned),
      };

      await saveNoteToDb(note);
    }

    event.target.value = "";
    await loadNotes();
    await updateStorageDisplay();
  } catch (error) {
    window.alert("Import impossible : fichier JSON invalide.");
  }
}

function syncToolbarState() {
  if (document.activeElement !== els.editor) {
    return;
  }

  const block = document.queryCommandValue("formatBlock");
  if (typeof block === "string" && block) {
    const normalized = block.replace(/[<>]/g, "").toUpperCase();
    els.blockStyleSelect.value = ["P", "H1", "H2", "BLOCKQUOTE"].includes(normalized)
      ? normalized
      : "P";
  }
}

function sanitizeHtml(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");

  doc.querySelectorAll("script, style, iframe, object, embed").forEach((node) => node.remove());

  doc.body.querySelectorAll("*").forEach((node) => {
    [...node.attributes].forEach((attr) => {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim().toLowerCase();

      if (name.startsWith("on")) {
        node.removeAttribute(attr.name);
      }

      if ((name === "href" || name === "src") && value.startsWith("javascript:")) {
        node.removeAttribute(attr.name);
      }
    });
  });

  return doc.body.innerHTML;
}

function htmlToPlainText(html) {
  const wrapper = document.createElement("div");
  wrapper.innerHTML = html;
  return (wrapper.textContent || wrapper.innerText || "").replace(/\s+/g, " ").trim();
}

function countWords(text) {
  if (!text.trim()) {
    return 0;
  }

  return text.trim().split(/\s+/).length;
}

function formatMegabytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(bytes > 1024 * 1024 ? 2 : 1)} Mo`;
}

function formatDate(value) {
  return new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function resetRegisterFields() {
  els.registerDisplayName.value = "";
  els.registerIdentifier.value = "";
  els.registerPassword.value = "";
  els.registerPasswordConfirm.value = "";
}

function normalizeIdentifier(value) {
  const normalized = String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

  return normalized;
}

async function hashPassword(password) {
  if (window.crypto?.subtle && window.TextEncoder) {
    const buffer = await window.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(password)
    );
    return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  return `fallback:${password}`;
}

async function copyCredentials() {
  const identifier = els.registerIdentifier.value.trim();
  const password = els.registerPassword.value.trim();

  if (!identifier || !password) {
    setAuthStatus("Choisis d’abord un identifiant et saisis un mot de passe", "error");
    return;
  }

  const payload = `Identifiant: ${identifier}\nMot de passe: ${password}`;

  try {
    await navigator.clipboard.writeText(payload);
    setAuthStatus("Identifiant et mot de passe copiés", "success");
  } catch (error) {
    setAuthStatus("Impossible de copier automatiquement. Tu peux les noter à la main.", "error");
  }
}

function setAuthStatus(message, type = "info") {
  els.authStatus.textContent = message;
  els.authStatus.dataset.type = type;
}

function clearAuthStatus() {
  els.authStatus.textContent = "";
  delete els.authStatus.dataset.type;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
