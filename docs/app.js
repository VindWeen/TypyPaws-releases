// Dán URL Web App từ Google Apps Script (kết thúc bằng /exec) vào đây:
const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbymkHElR2EcTvVClI9SJ--CCv3auZD1PiV9PlwCqgmmHYdI2v2pR-Xcux7-IP8mIuV7/exec";
const GITHUB_RELEASES_API = "https://api.github.com/repos/VindWeen/TypyPaws-releases/releases?per_page=100";
const RELEASE_CACHE_KEY = "typypaws_latest_release_v2";
const RELEASE_CACHE_TTL_MS = 10 * 60 * 1000;

const PAGE_SIZE = 10;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 6 * 1024 * 1024;

let selectedCategory = "Báo lỗi";
let statusFilter = "open";
let currentPage = 1;
let allItems = [];
let hasLoadedBoard = false;
let selectedFile = null;
let previewObjectUrl = null;

const el = (id) => document.getElementById(id);

function getAppContextFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const v = (params.get("v") || "").trim();
  const pet = (params.get("pet") || "").trim();
  if (!v && !pet) return "";
  return [v ? `v${v}` : "", pet].filter(Boolean).join(" • ");
}

function formatFeedbackDate(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";

  if (/^\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}$/.test(s)) {
    return s.replace(/\s+/, " • ");
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    const dd = String(parsed.getDate()).padStart(2, "0");
    const mm = String(parsed.getMonth() + 1).padStart(2, "0");
    const yyyy = parsed.getFullYear();
    const hh = String(parsed.getHours()).padStart(2, "0");
    const min = String(parsed.getMinutes()).padStart(2, "0");
    return `${dd}/${mm}/${yyyy} • ${hh}:${min}`;
  }

  return s.length > 26 ? `${s.slice(0, 24)}…` : s;
}

function showAlert(type, message) {
  const box = el("submit-alert");
  box.className = `alert ${type}`;
  box.textContent = message;
}

function clearAlert() {
  const box = el("submit-alert");
  box.className = "alert hidden";
  box.textContent = "";
}

function clearSelectedFile() {
  selectedFile = null;
  if (previewObjectUrl) {
    URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = null;
  }
  el("attachment").value = "";
  el("dropzone").classList.remove("has-file");
  el("dropzone-empty").classList.remove("hidden");
  el("dropzone-selected").classList.add("hidden");
  el("dropzone-thumb").classList.add("hidden");
  el("dropzone-thumb").removeAttribute("src");
  el("dropzone-video-badge").classList.add("hidden");
}

function setSelectedFile(file) {
  clearSelectedFile();
  if (!file) return;

  const allowedTypes = [
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
    "video/mp4",
    "video/webm",
  ];
  if (allowedTypes.indexOf(file.type) === -1) {
    showAlert("error", "Định dạng file chưa hỗ trợ. Vui lòng chọn PNG, JPG, WebP, GIF, MP4 hoặc WebM.");
    return;
  }

  clearAlert();
  selectedFile = file;
  const mb = (file.size / (1024 * 1024)).toFixed(2);

  el("dropzone").classList.add("has-file");
  el("dropzone-empty").classList.add("hidden");
  el("dropzone-selected").classList.remove("hidden");
  el("dropzone-file-name").textContent = file.name;
  el("dropzone-file-size").textContent = `${mb} MB • ${file.type.startsWith("video/") ? "Video clip" : "Hình ảnh"}`;

  if (file.type.startsWith("image/")) {
    previewObjectUrl = URL.createObjectURL(file);
    el("dropzone-thumb").src = previewObjectUrl;
    el("dropzone-thumb").classList.remove("hidden");
  } else {
    el("dropzone-video-badge").classList.remove("hidden");
  }
}

function switchTab(tab) {
  const isSubmit = tab === "submit";
  el("panel-submit").classList.toggle("hidden", !isSubmit);
  el("panel-board").classList.toggle("hidden", isSubmit);
  el("tab-btn-submit").classList.toggle("active", isSubmit);
  el("tab-btn-submit").setAttribute("aria-selected", String(isSubmit));
  el("tab-btn-board").classList.toggle("active", !isSubmit);
  el("tab-btn-board").setAttribute("aria-selected", String(!isSubmit));

  if (!isSubmit && !hasLoadedBoard) {
    void loadFeedbackBoard();
  }
}

async function compressImageIfNeeded(file) {
  if (file.type === "image/gif" || file.size <= 1.2 * 1024 * 1024) {
    return file;
  }
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 1600;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (blob && blob.size < file.size) {
            resolve(new File([blob], file.name, { type: "image/jpeg" }));
          } else {
            resolve(file);
          }
        },
        "image/jpeg",
        0.85
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      const comma = res.indexOf(",");
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error("Không đọc được file đính kèm."));
    reader.readAsDataURL(file);
  });
}

function statusDotClass(status) {
  if (status === "Đã xong") return "dot-done";
  if (status === "Đang xử lý") return "dot-wip";
  if (status === "Đã ghi nhận") return "dot-ack";
  return "dot-new";
}

function isOpenStatus(status) {
  return status !== "Đã xong";
}

function updateFilterCounts() {
  const counts = {
    open: 0,
    all: allItems.length,
    new: 0,
    wip: 0,
    ack: 0,
    done: 0,
  };
  for (const item of allItems) {
    if (isOpenStatus(item.status)) counts.open++;
    if (item.status === "Mới") counts.new++;
    else if (item.status === "Đang xử lý") counts.wip++;
    else if (item.status === "Đã ghi nhận") counts.ack++;
    else if (item.status === "Đã xong") counts.done++;
  }
  const openEl = el("count-open");
  if (openEl) openEl.textContent = String(counts.open);
  el("count-all").textContent = String(counts.all);
  el("count-new").textContent = String(counts.new);
  el("count-wip").textContent = String(counts.wip);
  el("count-ack").textContent = String(counts.ack);
  el("count-done").textContent = String(counts.done);

  const tabCount = el("tab-board-count");
  tabCount.textContent = String(counts.all);
  tabCount.classList.toggle("hidden", counts.all === 0);
}

function renderLoadingSkeleton() {
  const container = el("feedback-list");
  container.textContent = "";
  for (let i = 0; i < 3; i++) {
    const row = document.createElement("div");
    row.className = "skeleton-row";
    const line1 = document.createElement("div");
    line1.className = "skel-line skel-short";
    const line2 = document.createElement("div");
    line2.className = "skel-line skel-long";
    row.append(line1, line2);
    container.appendChild(row);
  }
}

function renderBoard() {
  updateFilterCounts();

  const catFilter = el("cat-filter").value;
  const sortOrder = el("sort-order").value;
  const query = el("search-box").value.trim().toLowerCase();

  let list = allItems.filter((item) => {
    if (statusFilter === "open" && !isOpenStatus(item.status)) return false;
    if (statusFilter !== "all" && statusFilter !== "open" && item.status !== statusFilter) return false;
    if (catFilter !== "all" && item.category !== catFilter) return false;
    if (query) {
      const hay = `${item.id} ${item.nickname} ${item.content} ${item.devReply}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (sortOrder === "oldest") {
    list = [...list].reverse();
  }

  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  const start = (currentPage - 1) * PAGE_SIZE;
  const pageItems = list.slice(start, start + PAGE_SIZE);

  const container = el("feedback-list");
  container.textContent = "";

  if (pageItems.length === 0) {
    el("board-status").textContent = "Không có kết quả nào.";
    const empty = document.createElement("div");
    empty.className = "empty-state";

    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "empty-pet-svg");
    svg.setAttribute("width", "104");
    svg.setAttribute("height", "70");
    svg.setAttribute("viewBox", "0 0 104 70");
    svg.setAttribute("fill", "none");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML =
      '<ellipse cx="52" cy="61" rx="34" ry="5" fill="#e6dfd0" />' +
      '<ellipse cx="50" cy="44" rx="28" ry="17" fill="#c4956a" stroke="#22221d" stroke-width="2.4" />' +
      '<circle cx="67" cy="28" r="3.6" fill="#c4956a" stroke="#22221d" stroke-width="2" />' +
      '<rect x="52" y="26" width="29" height="22" rx="11" fill="#c4956a" stroke="#22221d" stroke-width="2.4" />' +
      '<rect x="66" y="34" width="16" height="11" rx="5.5" fill="#8b5e3c" stroke="#22221d" stroke-width="2" />' +
      '<path d="M58 34 Q61 36.5 64 34" stroke="#22221d" stroke-width="2" stroke-linecap="round" />' +
      '<path d="M72 37.5 L73.5 38.6 M77.5 37.5 L76 38.6" stroke="#22221d" stroke-width="1.8" stroke-linecap="round" />' +
      '<ellipse cx="59" cy="39" rx="2.4" ry="1.3" fill="#e88d72" opacity="0.6" />' +
      '<circle cx="66" cy="20" r="5" fill="#f59e0b" stroke="#22221d" stroke-width="2" />' +
      '<path d="M66 15 Q70.5 11.5 73 14.5 Q69.5 16.6 66 15 Z" fill="#22c55e" stroke="#22221d" stroke-width="1.5" stroke-linejoin="round" />' +
      '<path d="M84 19 L89 19 L84 24 L89 24" stroke="#787161" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />' +
      '<path d="M92 11 L98 11 L92 17 L98 17" stroke="#787161" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />';

    const msg = document.createElement("p");
    msg.textContent =
      allItems.length === 0
        ? "Capybara đang ngủ chờ góp ý đầu tiên. Hãy chia sẻ với TypyPaws nhé!"
        : "Chưa có mục nào khớp với bộ lọc hiện tại.";

    empty.append(svg, msg);
    container.appendChild(empty);
    el("pagination").classList.add("hidden");
    return;
  }

  el("board-status").textContent = `Hiển thị ${list.length} phản hồi`;

  for (const item of pageItems) {
    const row = document.createElement("article");
    row.className = "fb-row";

    const head = document.createElement("div");
    head.className = "fb-head";

    const catSpan = document.createElement("span");
    catSpan.className = `fb-cat ${item.category === "Báo lỗi" ? "cat-bug" : "cat-idea"}`;
    catSpan.textContent = item.category;

    const statusBadge = document.createElement("span");
    statusBadge.className = "fb-status";
    const dot = document.createElement("span");
    dot.className = `status-dot ${statusDotClass(item.status)}`;
    const statusText = document.createElement("span");
    statusText.textContent = item.status;
    statusBadge.append(dot, statusText);

    const nickSpan = document.createElement("span");
    nickSpan.className = "fb-nick";
    nickSpan.textContent = item.nickname || "Ẩn danh";

    const dateSpan = document.createElement("span");
    dateSpan.className = "fb-date";
    dateSpan.textContent = formatFeedbackDate(item.createdAt);

    head.append(catSpan, statusBadge, nickSpan, dateSpan);
    row.appendChild(head);

    const bodyP = document.createElement("p");
    bodyP.className = "fb-content";
    bodyP.textContent = item.content;
    row.appendChild(bodyP);

    if (item.devReply) {
      const thread = document.createElement("div");
      thread.className = "fb-reply-thread";

      const author = document.createElement("div");
      author.className = "fb-reply-author";

      const avatar = document.createElement("img");
      avatar.className = "fb-reply-avatar";
      avatar.src = "./favicon.png";
      avatar.alt = "";

      const authorName = document.createElement("span");
      authorName.textContent = "TypyPaws phản hồi";

      author.append(avatar, authorName);

      const replyText = document.createElement("div");
      replyText.className = "fb-reply-text";
      replyText.textContent = item.devReply;

      thread.append(author, replyText);
      row.appendChild(thread);
    }

    container.appendChild(row);
  }

  if (totalPages > 1) {
    el("pagination").classList.remove("hidden");
    el("page-info").textContent = `Trang ${currentPage} / ${totalPages}`;
    el("prev-page").disabled = currentPage <= 1;
    el("next-page").disabled = currentPage >= totalPages;
  } else {
    el("pagination").classList.add("hidden");
  }
}

async function loadFeedbackBoard() {
  if (APPS_SCRIPT_URL.indexOf("PASTE_YOUR_") === 0) {
    el("board-status").textContent = "Chưa cấu hình APPS_SCRIPT_URL trong app.js.";
    return;
  }
  el("board-status").textContent = "Đang tải danh sách góp ý...";
  renderLoadingSkeleton();
  try {
    const res = await fetch(APPS_SCRIPT_URL);
    const data = await res.json();
    if (!data.ok) {
      el("board-status").textContent = data.error || "Không tải được dữ liệu.";
      el("feedback-list").textContent = "";
      return;
    }
    const isFirstLoad = !hasLoadedBoard;
    allItems = Array.isArray(data.items) ? data.items : [];
    if (
      isFirstLoad &&
      statusFilter === "open" &&
      allItems.length > 0 &&
      !allItems.some((item) => isOpenStatus(item.status))
    ) {
      statusFilter = "all";
      document.querySelectorAll(".filter-pill").forEach((b) => {
        b.classList.toggle("active", b.dataset.status === "all");
      });
    }
    hasLoadedBoard = true;
    renderBoard();
  } catch (_) {
    el("board-status").textContent = "Lỗi kết nối khi tải danh sách góp ý.";
    el("feedback-list").textContent = "";
  }
}

function readCachedRelease() {
  try {
    const raw = sessionStorage.getItem(RELEASE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.url || typeof parsed.ts !== "number") return null;
    if (Date.now() - parsed.ts > RELEASE_CACHE_TTL_MS) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function writeCachedRelease(info) {
  try {
    sessionStorage.setItem(RELEASE_CACHE_KEY, JSON.stringify({ ...info, ts: Date.now() }));
  } catch (_) {
    // Ignore storage failures in restricted browsing contexts.
  }
}

function pickExeAsset(release) {
  const assets = Array.isArray(release && release.assets) ? release.assets : [];
  return (
    assets.find((a) => a && typeof a.name === "string" && /-setup\.exe$/i.test(a.name)) ||
    assets.find((a) => a && typeof a.name === "string" && /\.exe$/i.test(a.name)) ||
    null
  );
}

function sumExeDownloads(release) {
  const assets = Array.isArray(release && release.assets) ? release.assets : [];
  return assets.reduce((sum, a) => {
    if (a && typeof a.name === "string" && /\.exe$/i.test(a.name) && typeof a.download_count === "number") {
      return sum + a.download_count;
    }
    return sum;
  }, 0);
}

async function fetchLatestInstallerInfo() {
  const cached = readCachedRelease();
  if (cached) return cached;

  const res = await fetch(GITHUB_RELEASES_API, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!res.ok) return null;

  const data = await res.json();
  if (!Array.isArray(data)) return null;

  const releases = data.filter((r) => r && !r.draft);
  const totalDownloads = releases.reduce((sum, r) => sum + sumExeDownloads(r), 0);

  const latestRelease =
    releases.find((r) => !r.prerelease && pickExeAsset(r)) ||
    releases.find((r) => pickExeAsset(r));

  if (!latestRelease) return null;

  const exeAsset = pickExeAsset(latestRelease);
  if (!exeAsset || !exeAsset.browser_download_url) return null;

  const tag = String(latestRelease.tag_name || "").trim();
  const sizeMb =
    typeof exeAsset.size === "number" && exeAsset.size > 0
      ? (exeAsset.size / (1024 * 1024)).toFixed(1)
      : "";
  const latestDownloads = sumExeDownloads(latestRelease);

  const info = {
    url: exeAsset.browser_download_url,
    name: exeAsset.name || "",
    tag,
    sizeMb,
    totalDownloads,
    latestDownloads,
  };
  writeCachedRelease(info);
  return info;
}

function initLatestDownloadButton() {
  const btn = el("download-latest-btn");
  const metaEl = el("download-latest-meta");
  if (!btn || !metaEl) return;

  let resolved = null;
  let metaText = metaEl.textContent || "Windows • Bộ cài .exe";
  let statusTimer = null;

  const applyResolved = (info) => {
    if (!info || !info.url) return;
    resolved = info;
    btn.href = info.url;
    btn.removeAttribute("target");
    btn.setAttribute("download", info.name || "");

    const hasDownloads = typeof info.totalDownloads === "number" && Number.isFinite(info.totalDownloads);
    const parts = [
      info.tag,
      info.sizeMb ? `${info.sizeMb} MB` : "",
      hasDownloads ? `${info.totalDownloads.toLocaleString("vi-VN")} lượt tải` : ".exe",
    ].filter(Boolean);
    metaText = parts.join(" • ");
    metaEl.textContent = metaText;

    if (hasDownloads) {
      const totalText = info.totalDownloads.toLocaleString("vi-VN");
      const hasLatest = typeof info.latestDownloads === "number" && Number.isFinite(info.latestDownloads);
      btn.title =
        hasLatest && info.tag
          ? `Tổng mọi phiên bản: ${totalText} lượt tải (${info.tag}: ${info.latestDownloads.toLocaleString("vi-VN")} lượt)`
          : `Tổng lượt tải: ${totalText} lượt`;
    }

    const footerVersion = el("footer-version");
    if (footerVersion && info.tag) {
      footerVersion.textContent = info.tag;
    }
  };

  const showStartingStatus = () => {
    if (statusTimer) clearTimeout(statusTimer);
    metaEl.textContent = "Đang bắt đầu tải...";
    statusTimer = setTimeout(() => {
      metaEl.textContent = metaText;
      statusTimer = null;
    }, 2500);
  };

  const pendingFetch = fetchLatestInstallerInfo()
    .then((info) => {
      if (info) applyResolved(info);
      return info;
    })
    .catch(() => null);

  btn.addEventListener("click", async (e) => {
    if (resolved) {
      showStartingStatus();
      return;
    }

    e.preventDefault();
    metaEl.textContent = "Đang lấy link tải...";
    const info = await pendingFetch;
    if (info && info.url) {
      applyResolved(info);
      showStartingStatus();
      window.location.assign(info.url);
    } else {
      metaEl.textContent = metaText;
      window.open(btn.href, "_blank", "noopener,noreferrer");
    }
  });
}

function initPeekingPets() {
  const pets = el("peeking-pets");
  if (!pets) return;

  let nextLeft = true;
  let tapTimer = null;

  const triggerTap = () => {
    pets.classList.remove("tap-left", "tap-right");
    pets.classList.add("is-typing", nextLeft ? "tap-left" : "tap-right");
    nextLeft = !nextLeft;

    if (tapTimer) clearTimeout(tapTimer);
    tapTimer = setTimeout(() => {
      pets.classList.remove("tap-left", "tap-right", "is-typing");
      tapTimer = null;
    }, 140);
  };

  ["content", "nickname"].forEach((id) => {
    const input = el(id);
    if (input) input.addEventListener("input", triggerTap);
  });

  pets.addEventListener("click", () => {
    triggerTap();
    setTimeout(triggerTap, 160);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  initLatestDownloadButton();
  initPeekingPets();

  const ctx = getAppContextFromUrl();
  if (ctx) {
    el("app-context-bar").classList.remove("hidden");
    el("app-context-text").textContent = ctx;
  }

  el("tab-btn-submit").addEventListener("click", () => switchTab("submit"));
  el("tab-btn-board").addEventListener("click", () => switchTab("board"));

  document.querySelectorAll(".cat-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".cat-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedCategory = btn.dataset.cat || "Báo lỗi";
    });
  });

  el("content").addEventListener("input", (e) => {
    el("char-count").textContent = `${e.target.value.length} / 1500`;
  });

  const dropzone = el("dropzone");
  const fileInput = el("attachment");

  dropzone.addEventListener("click", (e) => {
    if (e.target.closest("#dropzone-clear")) return;
    fileInput.click();
  });

  dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    setSelectedFile(file || null);
  });

  ["dragenter", "dragover"].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.add("drag-over");
    });
  });

  ["dragleave", "drop"].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove("drag-over");
    });
  });

  dropzone.addEventListener("drop", (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) {
      setSelectedFile(file);
    }
  });

  el("dropzone-clear").addEventListener("click", (e) => {
    e.stopPropagation();
    clearSelectedFile();
  });

  el("feedback-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAlert();

    if (APPS_SCRIPT_URL.indexOf("PASTE_YOUR_") === 0) {
      showAlert("error", "Chưa điền APPS_SCRIPT_URL trong docs/app.js.");
      return;
    }

    const content = el("content").value.trim();
    if (content.length < 5) {
      showAlert("error", "Vui lòng nhập nội dung ít nhất 5 ký tự.");
      return;
    }

    const btn = el("submit-btn");
    btn.disabled = true;
    btn.textContent = "Đang gửi...";

    try {
      let attachment = null;
      const rawFile = selectedFile;
      if (rawFile) {
        const isVideo = rawFile.type.startsWith("video/");
        let fileToSend = rawFile;
        if (!isVideo) {
          fileToSend = await compressImageIfNeeded(rawFile);
        }
        const limit = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
        if (fileToSend.size > limit) {
          showAlert(
            "error",
            isVideo
              ? "Clip vượt quá 6 MB. Hãy tải lên Drive/YouTube (Unlisted) rồi dán link vào ô bên cạnh nhé."
              : "Ảnh sau khi nén vẫn vượt quá 5 MB."
          );
          btn.disabled = false;
          btn.textContent = "Gửi phản hồi";
          return;
        }
        const dataBase64 = await fileToBase64(fileToSend);
        attachment = {
          name: fileToSend.name,
          mimeType: fileToSend.type,
          dataBase64,
        };
      }

      const payload = {
        nickname: el("nickname").value.trim(),
        category: selectedCategory,
        content,
        appContext: ctx,
        mediaLink: el("media-link").value.trim(),
        attachment,
        website: el("honeypot").value,
      };

      const res = await fetch(APPS_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data.ok) {
        showAlert("error", data.error || "Gửi thất bại, vui lòng thử lại.");
      } else {
        showAlert("success", `Đã gửi thành công! Mã theo dõi của bạn là #${data.id}.`);
        el("feedback-form").reset();
        el("char-count").textContent = "0 / 1500";
        clearSelectedFile();
        hasLoadedBoard = false;
      }
    } catch (_) {
      showAlert("error", "Không thể kết nối tới máy chủ góp ý. Vui lòng thử lại sau.");
    } finally {
      btn.disabled = false;
      btn.textContent = "Gửi phản hồi";
    }
  });

  el("status-filters").addEventListener("click", (e) => {
    const btn = e.target.closest(".filter-pill");
    if (!btn) return;
    document.querySelectorAll(".filter-pill").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    statusFilter = btn.dataset.status || "all";
    currentPage = 1;
    renderBoard();
  });

  el("cat-filter").addEventListener("change", () => {
    currentPage = 1;
    renderBoard();
  });
  el("sort-order").addEventListener("change", () => {
    currentPage = 1;
    renderBoard();
  });
  el("search-box").addEventListener("input", () => {
    currentPage = 1;
    renderBoard();
  });
  el("refresh-btn").addEventListener("click", () => {
    void loadFeedbackBoard();
  });
  el("prev-page").addEventListener("click", () => {
    if (currentPage > 1) {
      currentPage--;
      renderBoard();
    }
  });
  el("next-page").addEventListener("click", () => {
    currentPage++;
    renderBoard();
  });
});
