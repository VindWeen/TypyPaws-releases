// Dán URL Web App từ Google Apps Script (kết thúc bằng /exec) vào đây:
const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbymkHElR2EcTvVClI9SJ--CCv3auZD1PiV9PlwCqgmmHYdI2v2pR-Xcux7-IP8mIuV7/exec";

const PAGE_SIZE = 10;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 6 * 1024 * 1024;

let selectedCategory = "Báo lỗi";
let statusFilter = "all";
let currentPage = 1;
let allItems = [];
let hasLoadedBoard = false;

const el = (id) => document.getElementById(id);

function getAppContextFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const v = (params.get("v") || "").trim();
  const pet = (params.get("pet") || "").trim();
  if (!v && !pet) return "";
  return [v ? `v${v}` : "", pet].filter(Boolean).join(" • ");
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

function switchTab(tab) {
  const isSubmit = tab === "submit";
  el("panel-submit").classList.toggle("hidden", !isSubmit);
  el("panel-board").classList.toggle("hidden", isSubmit);
  el("tab-btn-submit").classList.toggle("active", isSubmit);
  el("tab-btn-board").classList.toggle("active", !isSubmit);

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

function statusBadgeClass(status) {
  if (status === "Đã xong") return "badge-status-done";
  if (status === "Đang xử lý") return "badge-status-wip";
  if (status === "Đã ghi nhận") return "badge-status-ack";
  return "badge-status-new";
}

function renderBoard() {
  const catFilter = el("cat-filter").value;
  const sortOrder = el("sort-order").value;
  const query = el("search-box").value.trim().toLowerCase();

  let list = allItems.filter((item) => {
    if (statusFilter !== "all" && item.status !== statusFilter) return false;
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
    el("board-status").textContent = "Chưa có mục nào khớp với bộ lọc hiện tại.";
    el("pagination").classList.add("hidden");
    return;
  }

  el("board-status").textContent = `Hiển thị ${list.length} phản hồi`;

  for (const item of pageItems) {
    const card = document.createElement("article");
    card.className = "fb-item";

    const head = document.createElement("div");
    head.className = "fb-head";

    const idSpan = document.createElement("span");
    idSpan.className = "fb-id";
    idSpan.textContent = `#${item.id}`;

    const catSpan = document.createElement("span");
    catSpan.className = `badge ${item.category === "Báo lỗi" ? "badge-bug" : "badge-idea"}`;
    catSpan.textContent = item.category;

    const stSpan = document.createElement("span");
    stSpan.className = `badge ${statusBadgeClass(item.status)}`;
    stSpan.textContent = item.status;

    const nickSpan = document.createElement("strong");
    nickSpan.textContent = item.nickname || "Ẩn danh";

    const dateSpan = document.createElement("span");
    dateSpan.className = "fb-meta";
    dateSpan.textContent = item.createdAt;

    head.append(idSpan, catSpan, stSpan, nickSpan, dateSpan);
    card.appendChild(head);

    const bodyP = document.createElement("p");
    bodyP.className = "fb-content";
    bodyP.textContent = item.content;
    card.appendChild(bodyP);

    if (item.devReply) {
      const replyBox = document.createElement("div");
      replyBox.className = "fb-reply";

      const replyTitle = document.createElement("div");
      replyTitle.className = "fb-reply-title";
      replyTitle.textContent = "Phản hồi từ TypyPaws:";

      const replyText = document.createElement("div");
      replyText.textContent = item.devReply;

      replyBox.append(replyTitle, replyText);
      card.appendChild(replyBox);
    }

    container.appendChild(card);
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
  try {
    const res = await fetch(APPS_SCRIPT_URL);
    const data = await res.json();
    if (!data.ok) {
      el("board-status").textContent = data.error || "Không tải được dữ liệu.";
      return;
    }
    allItems = Array.isArray(data.items) ? data.items : [];
    hasLoadedBoard = true;
    renderBoard();
  } catch (_) {
    el("board-status").textContent = "Lỗi kết nối khi tải danh sách góp ý.";
  }
}

document.addEventListener("DOMContentLoaded", () => {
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

  el("attachment").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) {
      el("file-info").textContent =
        "Ảnh/video chỉ gửi riêng cho tác giả qua Drive cá nhân, không hiện công khai.";
      return;
    }
    const mb = (file.size / (1024 * 1024)).toFixed(2);
    el("file-info").textContent = `Đã chọn: ${file.name} (${mb} MB)`;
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
      const rawFile = el("attachment").files && el("attachment").files[0];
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
              ? "Clip vượt quá 6 MB. Hãy dán link video vào ô bên cạnh nhé."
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
        el("file-info").textContent =
          "Ảnh/video chỉ gửi riêng cho tác giả qua Drive cá nhân, không hiện công khai.";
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
