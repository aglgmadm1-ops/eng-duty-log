// ============================================================================
// === [模組 1] 初始化 Firebase 連線（讀取外部獨立設定檔 config.js） ===
// ============================================================================
if (typeof CONFIG === "undefined") {
  alert("系統錯誤：找不到 config.js 設定檔，請確認 config.js 已上傳至同一目錄！");
}

firebase.initializeApp(CONFIG.FIREBASE);
const auth = firebase.auth();
const db = firebase.firestore();

// ============================================================================
// === [模組 2] 全域狀態管理 ===
// ============================================================================
const FALLBACK_SHARED_GEMINI_KEY = "";
const PASSWORD_MAX_AGE_DAYS = 90; // 每三個月（90 天）須強制變更密碼

let APP_STATE = {
  currentUser: null,
  userProfile: null,
  is2FAVerified: false,
  isEditMode: false,
  isChecklistEditing: false,
  isKeyListEditing: false,
  lastFocusedCircleInput: null,
  currentDate: "",
  currentShift: "日班",
  currentLogData: null,
  pendingAiEvents: null,
  sharedGeminiApiKey: FALLBACK_SHARED_GEMINI_KEY,
  allowHistoryEdit: true,
  autoAuditNotify: true,
  reportUnits: [...CONFIG.DEFAULT_REPORT_UNITS],
  calendarYear: new Date().getFullYear(),
  calendarMonth: new Date().getMonth(),
  historyLayoutMode: "calendar",
  selectedBatchIds: new Set(),
  currentMonthExistingIds: [],
  currentMonthRosterMap: {},
  auditLogsCache: [],
  userNameByEmailMap: {},
  approvedAdminsCache: [],
  currentManualAuditReport: null,
  weatherMetric: "wind",
  weatherData: null,
  weatherTimerId: null,
  weatherExpanded: null,
  latestChecklist2Text: "",
  runwayOverride: "auto",
  enableEventPhotos: false
};

const STORAGE_KEY_SAVED_EMAIL = "tya_duty_saved_email_v1";
const SESSION_KEY_2FA_TRUST = "tya_duty_2fa_trust_v1";
const STORAGE_KEY_2FA_TRUST_PERSIST = "tya_duty_2fa_trust_persist_v1";
const STORAGE_KEY_DEVICE_ID = "tya_duty_device_fp_v1";
const LOCAL_OVERRIDE_GEMINI_KEY = "tya_duty_local_gemini_key_v1";

// ============================================================================
// === [模組 3] 工具函式、來源裝置指紋、操作稽核寫入與信件一鍵解鎖處理 ===
// ============================================================================
function showLoader(text = "系統處理中，請稍候...") {
  document.getElementById("loader-text").innerText = text;
  document.getElementById("global-loader").classList.remove("hidden");
  document.getElementById("global-loader").classList.add("flex");
}

function hideLoader() {
  document.getElementById("global-loader").classList.add("hidden");
  document.getElementById("global-loader").classList.remove("flex");
}

function getTodayStr() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function getCurrentShiftInfo() {
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const dayStart = 8 * 60 + 30;   // 08:30
  const nightStart = 20 * 60 + 30; // 20:30

  if (mins >= dayStart && mins < nightStart) {
    // 08:30 ~ 20:29 -> 當日 日班
    return { date: getTodayStr(), shift: "日班" };
  } else if (mins >= nightStart) {
    // 20:30 ~ 23:59 -> 當日 夜班
    return { date: getTodayStr(), shift: "夜班" };
  } else {
    // 00:00 ~ 08:29 -> 前一日 夜班（跨日夜班尚未交接）
    return { date: getDaysAgoStr(1), shift: "夜班" };
  }
}

function getDaysAgoStr(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatROCDate(isoDateStr) {
  if (!isoDateStr) return "";
  const [y, m, d] = isoDateStr.split("-").map(Number);
  const rocYear = y - 1911;
  return `${rocYear}.${String(m).padStart(2, "0")}.${String(d).padStart(2, "0")}`;
}

function getShiftDocId(dateStr, shiftType) {
  const code = shiftType === "日班" ? "D" : "N";
  return `${dateStr}_${code}`;
}

function getPreviousShiftInfo(dateStr, shiftType) {
  if (shiftType === "夜班") {
    return { date: dateStr, shift: "日班" };
  } else {
    const d = new Date(dateStr + "T00:00:00");
    d.setDate(d.getDate() - 1);
    const prevDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { date: prevDate, shift: "夜班" };
  }
}

function getNextCircleNumber(keysArray) {
  let maxIndex = -1;
  (keysArray || []).forEach(k => {
    CONFIG.CIRCLE_NUMBERS.forEach((sym, idx) => {
      if (k.name && k.name.includes(sym) && idx > maxIndex) {
        maxIndex = idx;
      }
    });
  });
  const nextIdx = Math.min(maxIndex + 1, CONFIG.CIRCLE_NUMBERS.length - 1);
  return CONFIG.CIRCLE_NUMBERS[nextIdx];
}

function getSourceFingerprint() {
  let devId = localStorage.getItem(STORAGE_KEY_DEVICE_ID);
  if (!devId) {
    devId = "DEV_" + Math.random().toString(36).slice(2, 10).toUpperCase();
    localStorage.setItem(STORAGE_KEY_DEVICE_ID, devId);
  }
  const platform = navigator.platform || "UnknownOS";
  const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? "Mobile" : "Desktop";
  const scr = `${window.screen?.width || 0}x${window.screen?.height || 0}`;
  return `${devId}|${isMobile}|${platform}|${scr}`;
}

async function writeAuditLog(category, actionLabel, targetId, detailText, extraMeta = {}) {
  try {
    const u = APP_STATE.currentUser;
    const p = APP_STATE.userProfile;

    const now = new Date();
    const datePart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const opUid = extraMeta.operatorUid || u?.uid || "anonymous";
    const opEmail = extraMeta.operatorEmail || p?.email || u?.email || "";
    const opName = extraMeta.operatorName || p?.name || APP_STATE.userNameByEmailMap[opEmail] || opEmail || "未知人員";

    await db.collection("audit_logs").add({
      operatorUid: opUid,
      operatorName: opName,
      operatorEmail: opEmail,
      operatorDept: extraMeta.operatorDept || p?.dept || "",
      operatorRole: extraMeta.operatorRole || p?.role || "",
      category: category,
      actionLabel: actionLabel,
      targetId: targetId || "",
      detailText: detailText || "",
      resultStatus: extraMeta.resultStatus || "SUCCESS",
      sourceFingerprint: getSourceFingerprint(),
      logDate: datePart,
      timestampStr: now.toLocaleString("zh-TW"),
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
  } catch (err) {
    console.warn("稽核紀錄寫入略過:", err);
  }
}

async function compressImageToDataUrl(file, maxWidth = 800, quality = 0.78) {
  let targetBlob = file;
  const fileNameLower = (file.name || "").toLowerCase();
  const isHeic = file.type === "image/heic" || file.type === "image/heif" ||
    fileNameLower.endsWith(".heic") || fileNameLower.endsWith(".heif");

  if (isHeic) {
    if (typeof heic2any === "undefined") {
      throw new Error("HEIC 轉檔元件尚未載入完成，請重新整理網頁後再試！");
    }
    const converted = await heic2any({
      blob: file,
      toType: "image/jpeg",
      quality: 0.85
    });
    targetBlob = Array.isArray(converted) ? converted[0] : converted;
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        resolve({
          dataUrl: canvas.toDataURL("image/jpeg", quality),
          width: w,
          height: h
        });
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(targetBlob);
  });
}

function fileToBase64Raw(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function checkAndConsumeUnlockTokenFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const token = (params.get("unlockToken") || "").trim();
  if (!token) return;

  const cleanUrl = window.location.origin + window.location.pathname + window.location.hash;
  window.history.replaceState({}, document.title, cleanUrl);

  showLoader("正在驗證一鍵自救解鎖連結...");
  try {
    const res = await fetch(CONFIG.GAS_WEB_APP_URL, {
      method: "POST",
      body: JSON.stringify({ action: "unlock_by_token", token: token })
    });
    const data = await res.json();
    hideLoader();
    alert(data.message || (data.success ? "已成功解除鎖定！" : "解鎖失敗"));
  } catch (err) {
    hideLoader();
    alert("解鎖請求發生錯誤：" + err.message);
  }
}

function hasValid2FATrustForEmail(emailLower) {
  const trustRaw = sessionStorage.getItem(SESSION_KEY_2FA_TRUST) || localStorage.getItem(STORAGE_KEY_2FA_TRUST_PERSIST);
  if (!trustRaw) return false;
  try {
    const trust = JSON.parse(trustRaw);
    const twelveHoursMs = 12 * 60 * 60 * 1000;
    const matchEmail = !emailLower || trust.email === emailLower;
    if (matchEmail && trust.email && (Date.now() - Number(trust.verifiedAt || 0)) < twelveHoursMs) {
      sessionStorage.setItem(SESSION_KEY_2FA_TRUST, JSON.stringify(trust));
      return true;
    }
  } catch (_) {}
  return false;
}

function revealLoginViewWithoutLoader() {
  hideLoader();
  const authSec = document.getElementById("view-auth");
  if (authSec && !APP_STATE.currentUser) {
    authSec.classList.remove("hidden");
  }
}

window.addEventListener("DOMContentLoaded", async () => {
  await checkAndConsumeUnlockTokenFromUrl();

  const savedEmail = localStorage.getItem(STORAGE_KEY_SAVED_EMAIL);
  if (savedEmail) {
    document.getElementById("login-email").value = savedEmail;
    document.getElementById("chk-remember-email").checked = true;
    document.getElementById("btn-clear-saved-email").classList.remove("hidden");
  }

  if (!hasValid2FATrustForEmail("")) {
    revealLoginViewWithoutLoader();
  }

  auth.onAuthStateChanged(async (user) => {
    if (APP_STATE.currentUser) return;
    if (!user) {
      revealLoginViewWithoutLoader();
      return;
    }

    const email = (user.email || "").toLowerCase();
    if (!hasValid2FATrustForEmail(email)) {
      revealLoginViewWithoutLoader();
      return;
    }

    showLoader("正在恢復登入狀態...");
    try {
      const userDoc = await db.collection("users").doc(user.uid).get();
      if (!userDoc.exists || userDoc.data().status !== "approved") {
        await auth.signOut();
        revealLoginViewWithoutLoader();
        return;
      }

      APP_STATE.currentUser = user;
      APP_STATE.userProfile = userDoc.data();
      APP_STATE.is2FAVerified = true;

      document.getElementById("view-auth").classList.add("hidden");
      document.getElementById("view-2fa").classList.add("hidden");
      await initAuthenticatedWorkspace(true);
      hideLoader();
    } catch (err) {
      console.error("自動恢復登入失敗:", err);
      revealLoginViewWithoutLoader();
    }
  });
});

function appendCompanyDomain(inputId) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const val = input.value.trim();
  const domain = CONFIG.COMPANY_EMAIL_DOMAIN;
  if (!val) {
    input.value = domain;
    input.focus();
    input.setSelectionRange(0, 0);
  } else if (!val.includes("@")) {
    input.value = val + domain;
  }
}

function clearSavedLoginEmail() {
  localStorage.removeItem(STORAGE_KEY_SAVED_EMAIL);
  document.getElementById("login-email").value = "";
  document.getElementById("chk-remember-email").checked = false;
  document.getElementById("btn-clear-saved-email").classList.add("hidden");
}

// ============================================================================
// === [模組 4] 身分驗證、忘記密碼、90 天強制改密、連錯 3 次鎖定與 2FA ===
// ============================================================================
function isPasswordExpired90Days(profile) {
  if (!profile) return false;
  const tsField = profile.passwordUpdatedAt || profile.createdAt;
  if (!tsField) return false;

  let baseMs = 0;
  if (typeof tsField.toMillis === "function") {
    baseMs = tsField.toMillis();
  } else if (tsField.seconds) {
    baseMs = Number(tsField.seconds) * 1000;
  } else if (typeof tsField === "number") {
    baseMs = tsField;
  } else if (typeof tsField === "string") {
    baseMs = new Date(tsField).getTime();
  }

  if (!baseMs || Number.isNaN(baseMs)) return false;
  const ninetyDaysMs = PASSWORD_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
  return (Date.now() - baseMs) >= ninetyDaysMs;
}

async function handleForgotPassword() {
  const emailInput = document.getElementById("login-email");
  let email = (emailInput?.value || "").trim().toLowerCase();

  if (!email) {
    const typed = prompt("請輸入要重設密碼的電子信箱（例如：name@taoyuan-airport.com）：");
    if (!typed) return;
    email = typed.trim().toLowerCase();
    if (emailInput) emailInput.value = email;
  }

  if (!email || !email.includes("@")) {
    alert("請輸入有效的電子信箱格式！");
    return;
  }

  showLoader("正在寄送密碼重設信件...");
  try {
    await auth.sendPasswordResetEmail(email);
    await writeAuditLog(
      "AUTH",
      "發送忘記密碼重設信",
      email,
      `已透過 Firebase 寄出密碼重設連結至 ${email}`,
      { operatorEmail: email, resultStatus: "PASSWORD_RESET" }
    );
    hideLoader();
    alert(`密碼重設信件已寄出至「${email}」，請至信箱（含垃圾郵件匣）點擊重設連結設定新密碼。`);
  } catch (err) {
    hideLoader();
    alert("寄送重設信失敗：" + err.message);
  }
}

async function handleForcePasswordChange(e) {
  e.preventDefault();
  const newPwd = document.getElementById("force-new-pwd").value;
  const confirmPwd = document.getElementById("force-confirm-pwd").value;

  if (newPwd !== confirmPwd) {
    alert("兩次輸入的新密碼不一致，請重新確認！");
    return;
  }
  const pwdRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;
  if (!pwdRegex.test(newPwd)) {
    alert("新密碼強度不足！請設定至少 8 碼，且包含「大寫英文、小寫英文及數字」。");
    return;
  }

  showLoader("正在更新密碼與 90 天定期更換紀錄...");
  try {
    await APP_STATE.currentUser.updatePassword(newPwd);
    const nowTs = firebase.firestore.FieldValue.serverTimestamp();
    await db.collection("users").doc(APP_STATE.currentUser.uid).update({
      passwordUpdatedAt: nowTs
    });
    APP_STATE.userProfile.passwordUpdatedAt = Date.now();

    await writeAuditLog(
      "AUTH",
      "完成每90天定期密碼變更",
      APP_STATE.currentUser.uid,
      "密碼已達 90 天更换期限，使用者完成強制變更密碼"
    );

    document.getElementById("force-new-pwd").value = "";
    document.getElementById("force-confirm-pwd").value = "";
    document.getElementById("view-force-pwd").classList.add("hidden");

    await finishEnteringWorkspace(false);
    hideLoader();
    alert("密碼已成功更新！已為您重設 90 天更換週期，歡迎進入系統。");
  } catch (err) {
    hideLoader();
    if (err.code === "auth/requires-recent-login") {
      alert("安全性驗證逾時，請重新登入一次後再完成密碼變更。");
      await handleLogout();
    } else {
      alert("更新密碼失敗：" + err.message);
    }
  }
}

function toggleAuthMode(mode) {
  const isLogin = mode === "login";
  document.getElementById("form-login").classList.toggle("hidden", !isLogin);
  document.getElementById("form-register").classList.toggle("hidden", isLogin);
  document.getElementById("tab-login").className = isLogin
    ? "flex-1 py-3 font-bold text-sky-600 border-b-2 border-sky-600 bg-sky-50/50"
    : "flex-1 py-3 font-bold text-slate-500 hover:text-slate-700";
  document.getElementById("tab-register").className = !isLogin
    ? "flex-1 py-3 font-bold text-sky-600 border-b-2 border-sky-600 bg-sky-50/50"
    : "flex-1 py-3 font-bold text-slate-500 hover:text-slate-700";
}

function handleRegDeptSelectChange() {
  const deptSel = document.getElementById("reg-dept-select").value;
  const customWrap = document.getElementById("reg-dept-custom-wrap");
  const roleSel = document.getElementById("reg-role");

  customWrap.classList.toggle("hidden", deptSel !== "CUSTOM");

  if (deptSel.startsWith("工程處")) {
    roleSel.value = "staff";
  } else if (deptSel.includes("監造")) {
    roleSel.value = "supervisor";
  }
  handleRoleChange();
}

function handleRoleChange() {
  const role = document.getElementById("reg-role").value;
  const emailInput = document.getElementById("reg-email");
  const hint = document.getElementById("reg-email-hint");
  const domainBtn = document.getElementById("btn-reg-append-domain");
  if (role === "staff") {
    emailInput.placeholder = "name@taoyuan-airport.com";
    hint.innerText = "工程處同仁請務必使用 @taoyuan-airport.com 公司信箱註冊。";
    domainBtn.classList.remove("hidden");
  } else {
    emailInput.placeholder = "supervisor@example.com";
    hint.innerText = "監造單位可使用外部公司或個人信箱，送出後由工程處管理員審核開通。";
    domainBtn.classList.add("hidden");
  }
}

async function handleRegister(e) {
  e.preventDefault();
  const deptSel = document.getElementById("reg-dept-select").value;
  const dept = deptSel === "CUSTOM"
    ? document.getElementById("reg-dept-custom").value.trim()
    : deptSel;

  if (!dept) {
    alert("請填寫科別或監造單位名稱！");
    return;
  }

  let role = document.getElementById("reg-role").value;
  if (dept.includes("工程處")) {
    role = "staff";
  }

  const email = document.getElementById("reg-email").value.trim().toLowerCase();
  const name = document.getElementById("reg-name").value.trim();
  const password = document.getElementById("reg-password").value;

  if (role === "staff" && !email.endsWith(CONFIG.COMPANY_EMAIL_DOMAIN)) {
    alert(`工程處人員註冊必須使用 ${CONFIG.COMPANY_EMAIL_DOMAIN} 信箱！`);
    return;
  }

  const pwdRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;
  if (!pwdRegex.test(password)) {
    alert("密碼強度不足！請設定至少 8 碼，且包含「大寫英文、小寫英文及數字」。");
    return;
  }

  showLoader("正在建立帳號與檢查審核設定...");
  try {
    let initialStatus = "pending";
    if (role === "staff" && email.endsWith(CONFIG.COMPANY_EMAIL_DOMAIN)) {
      const sysSnap = await db.collection("settings").doc("global").get();
      if (sysSnap.exists && sysSnap.data().autoApproveStaff === true) {
        initialStatus = "approved";
      }
    }

    const cred = await auth.createUserWithEmailAndPassword(email, password);
    const nowTs = firebase.firestore.FieldValue.serverTimestamp();
    await db.collection("users").doc(cred.user.uid).set({
      uid: cred.user.uid,
      email: email,
      name: name,
      dept: dept,
      role: role,
      status: initialStatus,
      createdAt: nowTs,
      passwordUpdatedAt: nowTs
    });

    await auth.signOut();
    hideLoader();

    if (initialStatus === "approved") {
      alert("註冊成功！系統目前開放工程處同仁免審核，請直接登入並進行信箱雙因子驗證。");
    } else {
      alert("註冊申請已送出！請通知工程處管理員進行帳號審核，審核通過後即可登入。");
    }
    toggleAuthMode("login");
  } catch (err) {
    hideLoader();
    alert("註冊失敗：" + err.message);
  }
}

async function checkLockoutBeforeAuth(email, sourceFingerprint) {
  try {
    const res = await fetch(CONFIG.GAS_WEB_APP_URL, {
      method: "POST",
      body: JSON.stringify({
        action: "check_lockout",
        email: email,
        sourceFingerprint: sourceFingerprint
      })
    });
    const data = await res.json();
    if (data && data.locked) {
      return data.message || "帳號或來源因連續錯誤達 3 次已封鎖 5 分鐘。";
    }
  } catch (_) {}
  return "";
}

async function reportAuthFailure(email, sourceFingerprint, failType) {
  try {
    const res = await fetch(CONFIG.GAS_WEB_APP_URL, {
      method: "POST",
      body: JSON.stringify({
        action: "record_auth_failure",
        email: email,
        sourceFingerprint: sourceFingerprint,
        failType: failType
      })
    });
    const data = await res.json();
    const isLocked = !!data?.locked;
    const statusTag = isLocked ? "LOCKED" : (failType === "驗證碼錯誤" ? "FAILED_2FA" : "FAILED_LOGIN");
    await writeAuditLog(
      "AUTH",
      isLocked ? `連錯3次封鎖5分鐘(${failType})` : failType,
      email || sourceFingerprint,
      data?.message || `${failType}，請重新輸入。`,
      { operatorEmail: email, resultStatus: statusTag }
    );
    return data?.message || `${failType}，請重新輸入。`;
  } catch (_) {
    await writeAuditLog(
      "AUTH",
      failType,
      email || sourceFingerprint,
      `${failType}，請重新輸入。`,
      { operatorEmail: email, resultStatus: failType === "驗證碼錯誤" ? "FAILED_2FA" : "FAILED_LOGIN" }
    );
    return `${failType}，請重新輸入。`;
  }
}

async function clearAuthLockoutOnSuccess(email, sourceFingerprint) {
  try {
    await fetch(CONFIG.GAS_WEB_APP_URL, {
      method: "POST",
      body: JSON.stringify({
        action: "clear_auth_lockout",
        email: email,
        sourceFingerprint: sourceFingerprint
      })
    });
  } catch (_) {}
}

async function handleLogin(e) {
  e.preventDefault();
  const consentChecked = !!document.getElementById("chk-privacy-consent")?.checked;
  if (!consentChecked) {
    alert("請先勾選「資安稽核與系統使用聲明」後再登入！");
    return;
  }

  const email = document.getElementById("login-email").value.trim().toLowerCase();
  const password = document.getElementById("login-password").value;
  const rememberEmail = document.getElementById("chk-remember-email").checked;
  const sourceFingerprint = getSourceFingerprint();

  if (rememberEmail) {
    localStorage.setItem(STORAGE_KEY_SAVED_EMAIL, email);
    document.getElementById("btn-clear-saved-email").classList.remove("hidden");
  } else {
    localStorage.removeItem(STORAGE_KEY_SAVED_EMAIL);
    document.getElementById("btn-clear-saved-email").classList.add("hidden");
  }

  showLoader("檢查鎖定狀態與驗證帳號密碼...");
  try {
    const lockMsg = await checkLockoutBeforeAuth(email, sourceFingerprint);
    if (lockMsg) {
      await writeAuditLog("AUTH", "鎖定期間嘗試登入遭拒", email, lockMsg, { operatorEmail: email, resultStatus: "LOCKED" });
      hideLoader();
      alert(lockMsg);
      return;
    }

    const cred = await auth.signInWithEmailAndPassword(email, password);
    const userDoc = await db.collection("users").doc(cred.user.uid).get();

    if (!userDoc.exists) {
      await auth.signOut();
      hideLoader();
      alert("找不到使用者權限資料，請聯繫系統管理員。");
      return;
    }

    const profile = userDoc.data();
    if (profile.status !== "approved") {
      await auth.signOut();
      hideLoader();
      alert(profile.status === "pending" ? "您的帳號尚在等待管理員審核中，請稍候。" : "您的帳號申請未通過或已被停權。");
      return;
    }

    APP_STATE.currentUser = cred.user;
    APP_STATE.userProfile = profile;
    APP_STATE.userNameByEmailMap[email] = profile.name || email;

    const trustRaw = sessionStorage.getItem(SESSION_KEY_2FA_TRUST) || localStorage.getItem(STORAGE_KEY_2FA_TRUST_PERSIST);
    if (trustRaw) {
      try {
        const trust = JSON.parse(trustRaw);
        const twelveHoursMs = 12 * 60 * 60 * 1000;
        if (trust.email === email && (Date.now() - trust.verifiedAt) < twelveHoursMs) {
          sessionStorage.setItem(SESSION_KEY_2FA_TRUST, JSON.stringify(trust));
          await clearAuthLockoutOnSuccess(email, sourceFingerprint);
          APP_STATE.is2FAVerified = true;
          hideLoader();
          document.getElementById("view-auth").classList.add("hidden");
          await initAuthenticatedWorkspace(true);
          return;
        }
      } catch (_) {}
    }

    APP_STATE.is2FAVerified = false;
    document.getElementById("view-auth").classList.add("hidden");
    document.getElementById("otp-target-email").innerText = email;
    document.getElementById("view-2fa").classList.remove("hidden");
    OTP_RESEND_STATE.inFlight = true;
    updateResendOtpButtonUI();
    hideLoader();

    // 非阻塞觸發寄信，先讓畫面立即跳轉至 2FA 並啟動防連按鎖定
    sendOTPToUser(email, "系統登入驗證碼")
      .then(() => {
        startOtpResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
      })
      .catch((otpErr) => {
        console.warn("背景寄送 OTP 失敗:", otpErr);
        const target = document.getElementById("otp-target-email");
        if (target) {
          target.innerHTML = `${escapeHtml(email)}<br><span class="text-rose-600 font-normal">驗證碼寄送失敗或逾時，請於冷卻後按「重新寄送驗證碼」</span>`;
        }
        startOtpResendCooldown(15);
      })
      .finally(() => {
        OTP_RESEND_STATE.inFlight = false;
        updateResendOtpButtonUI();
      });
  } catch (err) {
    const failMsg = await reportAuthFailure(email, sourceFingerprint, "密碼錯誤");
    hideLoader();
    alert("登入失敗：" + failMsg);
  }
}

const OTP_RESEND_COOLDOWN_SECONDS = 60;
let OTP_RESEND_STATE = {
  timerId: null,
  remaining: 0,
  inFlight: false
};

function updateResendOtpButtonUI() {
  const btn = document.getElementById("btn-resend-otp");
  if (!btn) return;
  if (OTP_RESEND_STATE.inFlight) {
    btn.disabled = true;
    btn.innerText = "寄送中...";
    return;
  }
  if (OTP_RESEND_STATE.remaining > 0) {
    btn.disabled = true;
    btn.innerText = `重新寄送驗證碼（${OTP_RESEND_STATE.remaining}s）`;
  } else {
    btn.disabled = false;
    btn.innerText = "重新寄送驗證碼";
  }
}

function startOtpResendCooldown(seconds = OTP_RESEND_COOLDOWN_SECONDS) {
  if (OTP_RESEND_STATE.timerId) {
    clearInterval(OTP_RESEND_STATE.timerId);
    OTP_RESEND_STATE.timerId = null;
  }
  OTP_RESEND_STATE.remaining = Math.max(0, Number(seconds || 0));
  updateResendOtpButtonUI();
  if (OTP_RESEND_STATE.remaining <= 0) return;

  OTP_RESEND_STATE.timerId = setInterval(() => {
    OTP_RESEND_STATE.remaining -= 1;
    if (OTP_RESEND_STATE.remaining <= 0) {
      OTP_RESEND_STATE.remaining = 0;
      clearInterval(OTP_RESEND_STATE.timerId);
      OTP_RESEND_STATE.timerId = null;
    }
    updateResendOtpButtonUI();
  }, 1000);
}

async function sendOTPToUser(email, subject = "系統登入驗證碼") {
  const res = await fetch(CONFIG.GAS_WEB_APP_URL, {
    method: "POST",
    body: JSON.stringify({
      action: "send_otp",
      email: email,
      subject: subject
    })
  });
  const data = await res.json();
  if (!data.success) {
    throw new Error(data.message || "無法寄送雙因子驗證碼");
  }
}

async function resendOTP() {
  if (!APP_STATE.currentUser) return;
  if (OTP_RESEND_STATE.inFlight || OTP_RESEND_STATE.remaining > 0) return;

  OTP_RESEND_STATE.inFlight = true;
  updateResendOtpButtonUI();
  showLoader("重新寄送 4 位數驗證碼...");
  try {
    await sendOTPToUser(APP_STATE.currentUser.email, "系統登入驗證碼");
    startOtpResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
    hideLoader();
    alert("新的 4 位數驗證碼已寄出，請至信箱查收（5 分鐘內有效；60 秒內請勿重複重送）。");
  } catch (err) {
    hideLoader();
    alert(err.message);
  } finally {
    OTP_RESEND_STATE.inFlight = false;
    updateResendOtpButtonUI();
  }
}

async function handleVerifyOTP(e) {
  e.preventDefault();
  const code = document.getElementById("otp-input").value.trim();
  const email = APP_STATE.currentUser.email;
  const sourceFingerprint = getSourceFingerprint();

  showLoader("正在核對動態驗證碼...");
  try {
    const res = await fetch(CONFIG.GAS_WEB_APP_URL, {
      method: "POST",
      body: JSON.stringify({
        action: "verify_otp",
        email: email,
        otp: code,
        sourceFingerprint: sourceFingerprint
      })
    });
    const data = await res.json();
    hideLoader();

    if (!data.success) {
      const st = data.resultStatus || (data.locked ? "LOCKED" : "FAILED_2FA");
      await writeAuditLog(
        "AUTH",
        data.locked ? "連錯3次封鎖5分鐘(驗證碼錯誤)" : "驗證碼錯誤",
        email,
        data.message || "驗證碼錯誤或已過期",
        { operatorEmail: email, resultStatus: st }
      );
      alert("驗證失敗：" + (data.message || "驗證碼錯誤或已過期"));
      return;
    }

    APP_STATE.is2FAVerified = true;
    const trustObj = {
      email: email,
      verifiedAt: Date.now()
    };
    sessionStorage.setItem(SESSION_KEY_2FA_TRUST, JSON.stringify(trustObj));
    localStorage.setItem(STORAGE_KEY_2FA_TRUST_PERSIST, JSON.stringify(trustObj));

    document.getElementById("view-2fa").classList.add("hidden");
    await initAuthenticatedWorkspace(false);
  } catch (err) {
    hideLoader();
    alert("驗證過程發生錯誤：" + err.message);
  }
}

async function handleLogout() {
  stopAirportWeatherAutoRefresh();
  await writeAuditLog("AUTH", "系統登出", APP_STATE.currentUser?.uid || "", "使用者主動登出系統");
  sessionStorage.removeItem(SESSION_KEY_2FA_TRUST);
  localStorage.removeItem(STORAGE_KEY_2FA_TRUST_PERSIST);
  await auth.signOut();
  location.reload();
}

// ============================================================================
// === [模組 5] 登入後工作區初始化、90 天密碼期限檢查與權限路由 ===
// ============================================================================
function updateNavUserBadge() {
  const p = APP_STATE.userProfile;
  if (!p) return;
  const roleLabel = p.role === "admin" ? "管理員" : (p.role === "supervisor" ? "監造單位" : "值班人員");
  const fullBadge = `${p.dept}｜${p.name} (${roleLabel})`;
  const mobileBadge = `${p.name} (${roleLabel})`;

  const deskEl = document.getElementById("nav-user-badge");
  if (deskEl) deskEl.innerText = fullBadge;

  const mobEl = document.getElementById("nav-user-badge-mobile");
  if (mobEl) {
    mobEl.innerText = mobileBadge;
    mobEl.classList.remove("hidden");
  }
}

async function initAuthenticatedWorkspace(isRestoredSession = false) {
  const p = APP_STATE.userProfile;

  // 檢查是否已滿 90 天（三個月）須強制變更密碼
  if (isPasswordExpired90Days(p)) {
    document.getElementById("nav-user-panel").classList.add("hidden");
    document.getElementById("view-force-pwd").classList.remove("hidden");
    return;
  }

  await finishEnteringWorkspace(isRestoredSession);
}

async function finishEnteringWorkspace(isRestoredSession = false) {
  const p = APP_STATE.userProfile;
  const navPanel = document.getElementById("nav-user-panel");
  navPanel.classList.remove("hidden");
  navPanel.classList.add("flex");

  updateNavUserBadge();

  await loadGlobalSettings();
  renderCircleNumberToolbar();
  initAiPasteListener();

  if (!isRestoredSession) {
    await writeAuditLog("AUTH", "登入驗證通過", p.uid, `${p.dept} ${p.name} 完成 2FA 登入並同意稽核聲明`);
  }

  const curShiftInfo = getCurrentShiftInfo();
  document.getElementById("select-shift-date").value = curShiftInfo.date;
  document.getElementById("select-shift-type").value = curShiftInfo.shift;
  document.getElementById("sup-date").value = curShiftInfo.date;
  document.getElementById("sup-shift").value = curShiftInfo.shift;
  document.getElementById("admin-roster-date").value = curShiftInfo.date;
  document.getElementById("admin-roster-shift").value = curShiftInfo.shift;
  APP_STATE.currentDate = curShiftInfo.date;
  APP_STATE.currentShift = curShiftInfo.shift;

  if (p.role === "supervisor") {
    document.getElementById("btn-nav-log").classList.add("hidden");
    document.getElementById("btn-nav-history").classList.remove("hidden");
    switchMainTab("supervisor");
  } else {
    if (p.role === "admin") {
      document.getElementById("btn-nav-admin").classList.remove("hidden");
      document.getElementById("btn-nav-audit").classList.remove("hidden");
    }
    switchMainTab("log");
    await viewCurrentReadonly();
  }

  startAirportWeatherAutoRefresh();
}

function loadOwnProfileForm() {
  const p = APP_STATE.userProfile;
  if (!p) return;
  document.getElementById("prof-email").value = p.email || "";
  document.getElementById("prof-dept").value = p.dept || "";
  document.getElementById("prof-name").value = p.name || "";
  document.getElementById("prof-new-pwd").value = "";
  document.getElementById("prof-confirm-pwd").value = "";
}

async function handleUpdateOwnProfile(e) {
  e.preventDefault();
  const newName = document.getElementById("prof-name").value.trim();
  const newPwd = document.getElementById("prof-new-pwd").value;
  const confirmPwd = document.getElementById("prof-confirm-pwd").value;

  if (!newName) {
    alert("真實姓名不可為空！");
    return;
  }

  if (newPwd || confirmPwd) {
    if (newPwd !== confirmPwd) {
      alert("兩次輸入的新密碼不一致，請重新確認！");
      return;
    }
    const pwdRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;
    if (!pwdRegex.test(newPwd)) {
      alert("新密碼強度不足！請設定至少 8 碼，且包含「大寫英文、小寫英文及數字」。");
      return;
    }
  }

  showLoader("正在更新個人資料...");
  try {
    const oldName = APP_STATE.userProfile.name;
    const updatePayload = { name: newName };
    if (newPwd) {
      updatePayload.passwordUpdatedAt = firebase.firestore.FieldValue.serverTimestamp();
    }

    await db.collection("users").doc(APP_STATE.currentUser.uid).update(updatePayload);
    APP_STATE.userProfile.name = newName;
    if (newPwd) {
      APP_STATE.userProfile.passwordUpdatedAt = Date.now();
    }
    updateNavUserBadge();

    if (newPwd) {
      await APP_STATE.currentUser.updatePassword(newPwd);
    }

    await writeAuditLog(
      "AUTH",
      newPwd ? "修改個人資料與密碼" : "修改個人資料",
      APP_STATE.currentUser.uid,
      `姓名由「${oldName}」改為「${newName}」${newPwd ? "，並已變更登入密碼（重設90天期限）" : ""}`
    );

    document.getElementById("prof-new-pwd").value = "";
    document.getElementById("prof-confirm-pwd").value = "";
    hideLoader();
    alert(newPwd ? "姓名與登入密碼已成功更新！" : "個人姓名已成功更新！");
  } catch (err) {
    hideLoader();
    if (err.code === "auth/requires-recent-login") {
      alert("變更密碼屬於高安全性操作，系統需要您重新登入一次後再修改密碼（姓名已更新）。");
    } else {
      alert("更新失敗：" + err.message);
    }
  }
}

async function loadGlobalSettings() {
  try {
    const sysRef = db.collection("settings").doc("global");
    const sysSnap = await sysRef.get();
    if (sysSnap.exists) {
      const data = sysSnap.data();
      if (Array.isArray(data.reportUnits) && data.reportUnits.length > 0) {
        APP_STATE.reportUnits = data.reportUnits;
      }
      if (data.geminiApiKey && data.geminiApiKey.trim()) {
        APP_STATE.sharedGeminiApiKey = data.geminiApiKey.trim();
      }
      APP_STATE.allowHistoryEdit = data.allowHistoryEdit !== false;
      APP_STATE.autoAuditNotify = data.autoAuditNotify !== false;
      APP_STATE.enableEventPhotos = data.enableEventPhotos === true;
    }
  } catch (e) {
    console.warn("讀取全域設定失敗，使用預設值:", e);
  }
  renderReportUnitDropdown();
  updateAiKeyBadgeStatus();
}

function renderReportUnitDropdown() {
  const sel = document.getElementById("evt-unit-select");
  if (!sel) return;
  sel.innerHTML = "";
  APP_STATE.reportUnits.forEach(u => {
    const opt = document.createElement("option");
    opt.value = u;
    opt.innerText = u;
    sel.appendChild(opt);
  });
  const customOpt = document.createElement("option");
  customOpt.value = "CUSTOM";
  customOpt.innerText = "其他（手動輸入）";
  sel.appendChild(customOpt);
}

function renderCircleNumberToolbar() {
  const bar = document.getElementById("circle-num-toolbar");
  if (!bar) return;
  bar.innerHTML = "";
  CONFIG.CIRCLE_NUMBERS.forEach(sym => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.innerText = sym;
    btn.className = "circle-num-btn px-2 py-0.5 bg-white hover:bg-amber-200 border border-slate-300 rounded font-bold text-slate-800 shadow-2xs transition";
    btn.onmousedown = (e) => {
      e.preventDefault();
      insertCircleSymbolToTarget(sym);
    };
    bar.appendChild(btn);
  });
}

function setLastFocusedCircleTarget(inputEl) {
  APP_STATE.lastFocusedCircleInput = inputEl;
}

function insertCircleSymbolToTarget(sym) {
  const target = APP_STATE.lastFocusedCircleInput || document.getElementById("key-remark");
  if (!target || target.disabled) return;

  const start = target.selectionStart ?? target.value.length;
  const end = target.selectionEnd ?? target.value.length;
  const text = target.value;
  target.value = text.substring(0, start) + sym + text.substring(end);
  target.focus();
  target.setSelectionRange(start + sym.length, start + sym.length);

  target.dispatchEvent(new Event("input", { bubbles: true }));
  target.dispatchEvent(new Event("change", { bubbles: true }));
}

function switchMainTab(tabName) {
  const sections = ["shift-selector-bar", "view-log-editor", "view-supervisor", "view-history", "view-profile", "view-admin", "view-audit"];
  sections.forEach(id => document.getElementById(id).classList.add("hidden"));

  document.querySelectorAll(".nav-tab-btn").forEach(btn => {
    btn.classList.remove("bg-sky-600");
    btn.classList.add("bg-slate-700");
  });
  const adminBtn = document.getElementById("btn-nav-admin");
  if (adminBtn && !adminBtn.classList.contains("hidden")) {
    adminBtn.classList.remove("bg-sky-600");
    adminBtn.classList.add("bg-amber-600");
  }
  const auditBtn = document.getElementById("btn-nav-audit");
  if (auditBtn && !auditBtn.classList.contains("hidden")) {
    auditBtn.classList.remove("bg-sky-600");
    auditBtn.classList.add("bg-purple-700");
  }

  if (tabName === "log") {
    if (APP_STATE.userProfile?.role === "supervisor") return;
    document.getElementById("shift-selector-bar").classList.remove("hidden");
    document.getElementById("view-log-editor").classList.remove("hidden");
    document.getElementById("btn-nav-log").classList.replace("bg-slate-700", "bg-sky-600");
  } else if (tabName === "supervisor") {
    document.getElementById("view-supervisor").classList.remove("hidden");
    document.getElementById("btn-nav-supervisor").classList.replace("bg-slate-700", "bg-sky-600");
    loadSupervisorForm();
  } else if (tabName === "history") {
    document.getElementById("view-history").classList.remove("hidden");
    document.getElementById("btn-nav-history").classList.replace("bg-slate-700", "bg-sky-600");
    renderHistoryCalendar();
  } else if (tabName === "profile") {
    document.getElementById("view-profile").classList.remove("hidden");
    document.getElementById("btn-nav-profile").classList.replace("bg-slate-700", "bg-sky-600");
    loadOwnProfileForm();
  } else if (tabName === "admin") {
    if (APP_STATE.userProfile?.role !== "admin") return;
    document.getElementById("view-admin").classList.remove("hidden");
    loadAdminDashboard();
  } else if (tabName === "audit") {
    if (APP_STATE.userProfile?.role !== "admin") return;
    document.getElementById("view-audit").classList.remove("hidden");
    initAuditFiltersIfEmpty();
    loadAuditLogs();
  }
}

// ============================================================================
// === [模組 6] 值班日誌資料載入、歷史封存防誤改與精準 Word 頁數估算 ===
// ============================================================================
// 班別交班時間與自動封存寬限（交班時間後 30 分鐘）
const SHIFT_HANDOVER_GRACE_MINUTES = 30;

function getShiftWindowBoundsMs(dateStr, shiftType, nowDate = new Date()) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  if (shiftType === "日班") {
    // 08:30 ~ 20:30，交班後 30 分鐘為 21:00
    const startMs = new Date(y, m - 1, d, 8, 30, 0, 0).getTime();
    const handoverMs = new Date(y, m - 1, d, 20, 30, 0, 0).getTime();
    const lockAtMs = handoverMs + SHIFT_HANDOVER_GRACE_MINUTES * 60 * 1000;
    return { startMs, handoverMs, lockAtMs };
  }
  // 夜班：當日 20:30 ~ 次日 08:30，交班後 30 分鐘為次日 09:00
  const startMs = new Date(y, m - 1, d, 20, 30, 0, 0).getTime();
  const handoverMs = new Date(y, m - 1, d + 1, 8, 30, 0, 0).getTime();
  const lockAtMs = handoverMs + SHIFT_HANDOVER_GRACE_MINUTES * 60 * 1000;
  return { startMs, handoverMs, lockAtMs };
}

function isWithinShiftEditableWindow(logData, nowDate = new Date()) {
  if (!logData || !logData.date || !logData.shift) return true;
  const bounds = getShiftWindowBoundsMs(logData.date, logData.shift, nowDate);
  if (!bounds) return true;
  return nowDate.getTime() <= bounds.lockAtMs;
}

function isShiftAutoLockedByPolicy(logData, nowDate = new Date()) {
  if (!logData) return false;
  if (APP_STATE.allowHistoryEdit) return false;
  return !isWithinShiftEditableWindow(logData, nowDate);
}

function isLogEffectivelyLocked(logData, nowDate = new Date()) {
  if (!logData) return false;
  if (APP_STATE.allowHistoryEdit) return false;
  return !!logData.isLocked || isShiftAutoLockedByPolicy(logData, nowDate);
}

function canUserUnlockThisLog(logData, nowDate = new Date()) {
  if (!logData) return false;
  if (APP_STATE.userProfile?.role === "admin") return true;
  if (APP_STATE.allowHistoryEdit) return true;
  return isWithinShiftEditableWindow(logData, nowDate);
}

function canUserEditThisLog(logData, nowDate = new Date()) {
  if (!logData) return false;
  if (APP_STATE.userProfile?.role === "admin") return true;

  if (!APP_STATE.allowHistoryEdit) {
    if (!isWithinShiftEditableWindow(logData, nowDate)) {
      return false;
    }
    if (logData.isLocked) {
      return false;
    }
  }
  return true;
}

function updateWordPageEstimate() {
  // 已改為擬真 A4 預覽視窗檢視，保留空函式相容既有事件綁定
}

function openDutyLogPreviewModal() {
  if (!APP_STATE.currentLogData) {
    alert("請先載入值班日誌！");
    return;
  }
  renderDutyLogA4Preview(APP_STATE.currentLogData);
  const modal = document.getElementById("modal-log-preview");
  modal.classList.remove("hidden");
  modal.classList.add("flex");
}

function closeDutyLogPreviewModal() {
  const modal = document.getElementById("modal-log-preview");
  modal.classList.add("hidden");
  modal.classList.remove("flex");
}

function renderDutyLogA4Preview(logData) {
  const body = document.getElementById("modal-log-preview-body");
  if (!body || !logData) return;

  // --- 第 1 頁：A4 正面 ---
  const checklistHtml = (logData.checklist || []).map(item => {
    const box = item.checked ? "■" : "□";
    const lblHtml = item.labelHtml || escapeHtml(item.label || "");
    const noteHtml = item.note
      ? ` <span style="background:#fef08a; padding:0 4px; font-weight:bold;">${escapeHtml(item.note)}</span>`
      : "";
    return `<div style="font-size:14.5px; font-weight:700; line-height:1.5; margin-bottom:3px;">${box} ${lblHtml}${noteHtml}</div>`;
  }).join("");

  const keys = logData.keys || [];
  let keyTableRowsHtml = "";
  for (let i = 0; i < keys.length; i += 4) {
    let tds = "";
    for (let j = 0; j < 4; j++) {
      const k = keys[i + j];
      const mark = k ? (k.status === "OK" ? "✓" : "✗") : "";
      const markColor = k && k.status !== "OK" ? "#dc2626" : "#000000";
      tds += `
        <td style="border:1px solid #000; padding:4px 6px; width:19%; font-size:13px;">${k ? escapeHtml(k.name) : ""}</td>
        <td style="border:1px solid #000; padding:4px 2px; width:6%; text-align:center; font-weight:bold; font-size:13.5px; color:${markColor};">${mark}</td>
      `;
    }
    keyTableRowsHtml += `<tr>${tds}</tr>`;
  }
  const keyRemarkHtml = logData.keyRemark
    ? `<span style="background:#fef08a; padding:0 4px;">${escapeHtml(logData.keyRemark)}</span>`
    : "無";
  keyTableRowsHtml += `
    <tr>
      <td colspan="8" style="border:1px solid #000; padding:5px 8px; font-size:13px; line-height:1.45;">
        <div>✓：數量正確。✗：數量有缺，請於備註說明(為鑰匙編號)；</div>
        <div><strong>備註：</strong>${keyRemarkHtml}</div>
      </td>
    </tr>
  `;

  const handoverHtml = logData.handoverHtml || CONFIG.DEFAULT_HANDOVER_HTML;
  const patrolSub = logData.patrolSubtitle || CONFIG.DEFAULT_PATROL_SUBTITLE;
  const defaultSlots = logData.shift === "日班"
    ? ["0830~1230", "1230~1630", "1630~2030"]
    : ["2030~0030", "0030~0430", "0430~0830"];

  const patrolRowsHtml = (logData.patrol || []).map((p, idx) => {
    const slotLabel = p.timeSlot || defaultSlots[idx] || "";
    const taxiwayVal = (p.taxiway || "").trim();
    const otherVal = (p.other || "").trim();
    const hasTaxiway = taxiwayVal.length > 0 && taxiwayVal !== "無";
    const hasOther = otherVal.length > 0 && otherVal !== "無";

    return `
      <tr>
        <td style="border:1px solid #000; padding:6px; text-align:center; font-weight:bold; font-size:13.5px; width:22%;">${escapeHtml(slotLabel)}</td>
        <td style="border:1px solid #000; padding:6px 10px; font-size:13.5px; line-height:1.5; width:58%;">
          <div>${p.rwy05L ? "■" : "□"}跑道：05L/23R &nbsp;&nbsp;&nbsp;&nbsp; ${p.rwy05R ? "■" : "□"}跑道：05R/23L</div>
          <div>${hasTaxiway ? "■" : "□"}滑行道：${escapeHtml(taxiwayVal)}</div>
          <div>${hasOther ? "■" : "□"}其他：${escapeHtml(otherVal)}</div>
        </td>
        <td style="border:1px solid #000; padding:6px; text-align:center; font-size:13.5px; width:20%;">
          ${p.result === "正常" ? "■" : "□"}正常 &nbsp;&nbsp; ${p.result === "異常" ? "■" : "□"}異常
        </td>
      </tr>
    `;
  }).join("");

  const page1Html = `
    <div class="mx-auto bg-white shadow-xl border border-slate-300" style="width:794px; max-width:100%; padding:28px 30px 22px 30px; font-family:'Microsoft JhengHei',sans-serif; color:#000;">
      <div class="flex items-center justify-between text-xs text-slate-400 mb-2">
        <span>【第 1 面｜A4 正面預覽】</span>
        <span>實際匯出為標準 2.25pt 粗外框格式</span>
      </div>
      <h2 style="text-align:center; font-size:18.5px; font-weight:bold; margin-bottom:8px;">
        桃園國際機場公司工程處值班日誌 (${formatROCDate(logData.date)}${escapeHtml(logData.shift)})
      </h2>
      <div style="border:2.5px solid #000;">
        <div style="padding:8px 12px 6px 12px;">
          <div style="font-size:15px; font-weight:bold; margin-bottom:6px;">接班例行檢核：</div>
          ${checklistHtml}
          <table style="width:100%; border-collapse:collapse; margin-top:8px;">
            ${keyTableRowsHtml}
          </table>
        </div>
        <div style="padding:4px 12px 10px 12px; border-bottom:1px solid #000; font-size:13.5px; line-height:1.5;">
          ${handoverHtml}
        </div>
        <div style="padding:8px 12px 10px 12px;">
          <div style="margin-bottom:6px;">
            <span style="font-size:15px; font-weight:bold;">當班巡檢紀錄</span>
            <span style="font-size:13px;">${escapeHtml(patrolSub)}：</span>
          </div>
          <table style="width:100%; border-collapse:collapse;">
            <tr>
              <th style="border:1px solid #000; padding:5px; text-align:center; font-size:13.5px; width:22%;">巡檢時間</th>
              <th style="border:1px solid #000; padding:5px; text-align:center; font-size:13.5px; width:58%;">巡檢區域</th>
              <th style="border:1px solid #000; padding:5px; text-align:center; font-size:13.5px; width:20%;">巡檢結果</th>
            </tr>
            ${patrolRowsHtml}
            <tr>
              <td style="border:1px solid #000; padding:6px; text-align:center; font-weight:bold; font-size:13.5px;">異常說明</td>
              <td colspan="2" style="border:1px solid #000; padding:6px 10px; font-size:13.5px;">${escapeHtml(logData.patrolAbnormalNote || "無")}</td>
            </tr>
          </table>
        </div>
      </div>
      <div style="text-align:right; font-size:12px; margin-top:6px;">(雙面列印)</div>
    </div>
  `;

  // --- 第 2 頁：A4 背面 ---
  const civilLines = (logData.supervisorReport?.civil || "無").split(/\r?\n/).filter(l => l.trim().length > 0);
  const powerLines = (logData.supervisorReport?.power || "無").split(/\r?\n/).filter(l => l.trim().length > 0);
  const civilHtml = (civilLines.length ? civilLines : ["無"]).map(l => `<div style="font-size:13.5px; line-height:1.45;">${escapeHtml(l)}</div>`).join("");
  const powerHtml = (powerLines.length ? powerLines : ["無"]).map(l => `<div style="font-size:13.5px; line-height:1.45;">${escapeHtml(l)}</div>`).join("");

  const closedArr = logData.events?.closed || [];
  const openArr = logData.events?.open || [];
  const closedHtml = closedArr.length
    ? closedArr.map((e, i) => `<div style="font-size:13.5px; line-height:1.45;">${i + 1}. ${escapeHtml(e.text)}</div>`).join("")
    : `<div style="font-size:13.5px; line-height:1.45;">無</div>`;
  const openHtml = openArr.length
    ? openArr.map((e, i) => `<div style="font-size:13.5px; line-height:1.45;">${i + 1}. ${escapeHtml(e.text)}</div>`).join("")
    : `<div style="font-size:13.5px; line-height:1.45;">無</div>`;

  const page2Html = `
    <div class="mx-auto bg-white shadow-xl border border-slate-300" style="width:794px; max-width:100%; padding:28px 30px 22px 30px; font-family:'Microsoft JhengHei',sans-serif; color:#000;">
      <div class="flex items-center justify-between text-xs text-slate-400 mb-2">
        <span>【第 2 面｜A4 背面預覽】</span>
        <span>請確認下方「值班人員／接班人員」簽章欄是否仍在第 2 面內</span>
      </div>
      <div style="border:2.5px solid #000;">
        <div style="padding:8px 12px 10px 12px; border-bottom:1px solid #000;">
          <div style="font-size:15px; font-weight:bold; margin-bottom:6px;">空側監造單位例行回報：(每日0730L及1930L，土木3號及動力10號回報)</div>
          <div style="font-size:13.5px; font-weight:bold; text-decoration:underline; margin-bottom:2px;">土木3號：</div>
          ${civilHtml}
          <div style="font-size:13.5px; font-weight:bold; text-decoration:underline; margin-top:8px; margin-bottom:2px;">動力10號：</div>
          ${powerHtml}
        </div>
        <div style="padding:8px 12px 10px 12px; border-bottom:1px solid #000;">
          <div style="font-size:15px; font-weight:bold; margin-bottom:6px;">臨時通報事件：(含系統告警、各單位通報、臨時發佈NOTAM、配合飛測等)</div>
          <div style="font-size:13.5px; font-weight:bold; margin-bottom:2px;">已結案：</div>
          ${closedHtml}
          <div style="font-size:13.5px; font-weight:bold; margin-top:8px; margin-bottom:2px;">未結案：</div>
          ${openHtml}
        </div>
        <table style="width:100%; border-collapse:collapse;">
          <tr>
            <th style="border-right:1px solid #000; border-bottom:1px solid #000; padding:8px; text-align:center; font-size:15px; width:50%;">值班人員</th>
            <th style="border-bottom:1px solid #000; padding:8px; text-align:center; font-size:15px; width:50%;">接班人員</th>
          </tr>
          <tr>
            <td style="border-right:1px solid #000; height:84px; text-align:center; color:#94a3b8; font-size:12px;">（蓋職章區）</td>
            <td style="height:84px; text-align:center; color:#94a3b8; font-size:12px;">（蓋職章區）</td>
          </tr>
        </table>
      </div>
      <div style="text-align:right; font-size:12px; margin-top:6px;">(雙面列印)</div>
    </div>
  `;

  // --- 第 3 頁起：現場照片預覽（若有） ---
  const photos = APP_STATE.enableEventPhotos ? (logData.eventPhotos || []) : [];
  let page3Html = "";
  if (photos.length > 0) {
    let rowsHtml = "";
    for (let i = 0; i < photos.length; i += 2) {
      const p1 = photos[i];
      const p2 = photos[i + 1];
      rowsHtml += `
        <tr>
          <td style="width:50%; padding:8px; text-align:center; vertical-align:top;">
            ${p1 ? `<img src="${p1.dataUrl}" style="max-width:100%; max-height:240px; border:1px solid #cbd5e1; margin:0 auto;" />${p1.caption ? `<div style="font-size:12.5px; font-weight:bold; margin-top:4px;">${escapeHtml(p1.caption)}</div>` : ""}` : ""}
          </td>
          <td style="width:50%; padding:8px; text-align:center; vertical-align:top;">
            ${p2 ? `<img src="${p2.dataUrl}" style="max-width:100%; max-height:240px; border:1px solid #cbd5e1; margin:0 auto;" />${p2.caption ? `<div style="font-size:12.5px; font-weight:bold; margin-top:4px;">${escapeHtml(p2.caption)}</div>` : ""}` : ""}
          </td>
        </tr>
      `;
    }

    page3Html = `
      <div class="mx-auto bg-white shadow-xl border border-slate-300" style="width:794px; max-width:100%; padding:28px 30px 22px 30px; font-family:'Microsoft JhengHei',sans-serif; color:#000;">
        <div class="flex items-center justify-between text-xs text-slate-400 mb-2">
          <span>【第 3 頁起｜現場處理照片紀錄預覽（共 ${photos.length} 張）】</span>
          <span>每列 2 張大圖並排</span>
        </div>
        <div style="border:2.5px solid #000; padding:10px;">
          <div style="font-size:15px; font-weight:bold; margin-bottom:8px;">現場處理照片紀錄：</div>
          <table style="width:100%; border-collapse:collapse;">${rowsHtml}</table>
        </div>
        <div style="text-align:right; font-size:12px; margin-top:6px;">(雙面列印)</div>
      </div>
    `;
  }

  body.innerHTML = page1Html + page2Html + page3Html;
}

async function viewCurrentReadonly() {
  const dateVal = document.getElementById("select-shift-date").value || getTodayStr();
  const shiftVal = document.getElementById("select-shift-type").value || "日班";
  APP_STATE.isEditMode = false;
  await loadShiftLog(dateVal, shiftVal, false);
}

async function enterEditShiftMode() {
  const dateVal = document.getElementById("select-shift-date").value;
  const shiftVal = document.getElementById("select-shift-type").value;
  if (!dateVal || !shiftVal) {
    alert("請先選擇「值班日期」與「值班班別」！例如：日班 或 夜班。");
    return;
  }
  await loadShiftLog(dateVal, shiftVal, true);
}

async function loadShiftLog(dateStr, shiftType, requestEdit) {
  APP_STATE.currentDate = dateStr;
  APP_STATE.currentShift = shiftType;
  APP_STATE.isChecklistEditing = false;
  APP_STATE.isKeyListEditing = false;
  const docId = getShiftDocId(dateStr, shiftType);

  showLoader(`正在載入 ${formatROCDate(dateStr)} ${shiftType} 日誌...`);
  try {
    const docSnap = await db.collection("duty_logs").doc(docId).get();
    const supSnap = await db.collection("supervisor_reports").doc(docId).get();
    const rosterSnap = await db.collection("duty_rosters").doc(docId).get();

    if (docSnap.exists) {
      APP_STATE.currentLogData = docSnap.data();
      if (!APP_STATE.currentLogData.patrolSubtitle) {
        APP_STATE.currentLogData.patrolSubtitle = CONFIG.DEFAULT_PATROL_SUBTITLE;
      }
      if (!APP_STATE.currentLogData.handoverHtml && APP_STATE.currentLogData.handoverNotes) {
        APP_STATE.currentLogData.handoverHtml = APP_STATE.currentLogData.handoverNotes
          .split(/\r?\n/).map(l => `<div>${escapeHtml(l)}</div>`).join("");
      }
      if (!Array.isArray(APP_STATE.currentLogData.eventPhotos)) {
        APP_STATE.currentLogData.eventPhotos = [];
      }
      if (!APP_STATE.currentLogData.dutyStaffName && rosterSnap.exists && rosterSnap.data().staffName) {
        APP_STATE.currentLogData.dutyStaffName = rosterSnap.data().staffName;
      }
    } else {
      APP_STATE.currentLogData = await buildNewLogFromPrevious(dateStr, shiftType);
      if (rosterSnap.exists && rosterSnap.data().staffName) {
        APP_STATE.currentLogData.dutyStaffName = rosterSnap.data().staffName;
      }
    }

    if (supSnap.exists) {
      const supData = supSnap.data();
      APP_STATE.currentLogData.supervisorReport = {
        civil: supData.civil || APP_STATE.currentLogData.supervisorReport.civil,
        power: supData.power || APP_STATE.currentLogData.supervisorReport.power,
        lastEditedBy: supData.lastEditedBy || "",
        lastEditedAt: supData.lastEditedAt || ""
      };
    }

    const nowDate = new Date();
    const shouldAutoLock = !APP_STATE.allowHistoryEdit && isShiftAutoLockedByPolicy(APP_STATE.currentLogData, nowDate);
    if (shouldAutoLock && !APP_STATE.currentLogData.isLocked) {
      APP_STATE.currentLogData.isLocked = true;
      APP_STATE.currentLogData.autoLockedAt = nowDate.toLocaleString("zh-TW");
      if (docSnap.exists && APP_STATE.userProfile?.role && APP_STATE.userProfile.role !== "supervisor") {
        try {
          await db.collection("duty_logs").doc(docId).set({
            isLocked: true,
            autoLockedAt: APP_STATE.currentLogData.autoLockedAt
          }, { merge: true });
        } catch (_) {}
      }
    }

    let finalEdit = false;
    if (requestEdit) {
      if (canUserEditThisLog(APP_STATE.currentLogData, nowDate)) {
        finalEdit = true;
      } else {
        finalEdit = false;
        const reasonText = shouldAutoLock
          ? "已超過交班時間 30 分鐘，系統自動封存鎖定"
          : "本班別已封存鎖定且已過交班時間";
        await writeAuditLog("LOG", "嘗試修改受保護歷史日誌遭攔截", docId, reasonText, { resultStatus: "DENIED" });
        hideLoader();
        alert(
          shouldAutoLock
            ? "此班別已超過交班時間 30 分鐘，系統已自動封存鎖定，僅提供唯讀檢視與匯出；如需修改請聯繫系統管理員。"
            : "此班別已封存鎖定且已過交班時間，無法解除鎖定或編輯；如需修改請聯繫系統管理員。"
        );
      }
    }

    APP_STATE.isEditMode = finalEdit;
    renderLogEditorUI(finalEdit);
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("載入日誌失敗：" + err.message);
  }
}

async function buildNewLogFromPrevious(dateStr, shiftType) {
  const prev = getPreviousShiftInfo(dateStr, shiftType);
  const prevDocId = getShiftDocId(prev.date, prev.shift);
  const prevSnap = await db.collection("duty_logs").doc(prevDocId).get();

  let inheritedChecklist = CONFIG.DEFAULT_CHECKLIST.map(c => ({
    id: c.id,
    label: c.label,
    labelHtml: escapeHtml(c.label),
    hasNote: c.hasNote,
    placeholder: c.placeholder || "補充說明（選填）",
    checked: true,
    note: (c.id === "chk_2" && APP_STATE.latestChecklist2Text) ? APP_STATE.latestChecklist2Text : ""
  }));
  let inheritedKeys = JSON.parse(JSON.stringify(CONFIG.DEFAULT_KEYS));
  let inheritedKeyRemark = "";
  let inheritedHandoverHtml = CONFIG.DEFAULT_HANDOVER_HTML;
  let inheritedPatrolSubtitle = CONFIG.DEFAULT_PATROL_SUBTITLE;
  let inheritedOpenEvents = [];

  if (prevSnap.exists) {
    const pData = prevSnap.data();
    if (pData.checklist && Array.isArray(pData.checklist)) {
      inheritedChecklist = pData.checklist.map((item, idx) => {
        const fallbackMeta = CONFIG.DEFAULT_CHECKLIST[idx] || {};
        const lbl = item.label || fallbackMeta.label || "";
        const itemId = item.id || `chk_${Date.now()}_${idx}`;
        const isWeatherItem = itemId === "chk_2" || lbl.includes("航機起降方向");
        const autoNote = (isWeatherItem && APP_STATE.latestChecklist2Text)
          ? APP_STATE.latestChecklist2Text
          : (item.note || "");
        return {
          id: itemId,
          label: lbl,
          labelHtml: item.labelHtml || escapeHtml(lbl),
          hasNote: item.hasNote !== undefined ? item.hasNote : (fallbackMeta.hasNote || false),
          placeholder: item.placeholder || fallbackMeta.placeholder || "補充說明（選填）",
          checked: item.checked !== undefined ? item.checked : true,
          note: autoNote
        };
      });
    }
    if (pData.keys && Array.isArray(pData.keys)) {
      inheritedKeys = sortKeysByCircleOrder(JSON.parse(JSON.stringify(pData.keys)));
    }
    if (pData.keyRemark !== undefined) {
      inheritedKeyRemark = pData.keyRemark;
    }
    if (pData.handoverHtml) {
      inheritedHandoverHtml = pData.handoverHtml;
    } else if (pData.handoverNotes) {
      inheritedHandoverHtml = pData.handoverNotes.split(/\r?\n/).map(l => `<div>${escapeHtml(l)}</div>`).join("");
    }
    if (pData.patrolSubtitle) inheritedPatrolSubtitle = pData.patrolSubtitle;

    if (pData.events && Array.isArray(pData.events.open)) {
      inheritedOpenEvents = pData.events.open.map(evt => {
        const text = evt.text.startsWith("(續前班)") ? evt.text : `(續前班)${evt.text}`;
        return {
          id: "evt_" + Date.now() + Math.random().toString(36).slice(2, 6),
          text,
          note: String(evt.note || "").trim()
        };
      });
    }
  }

  const timeSlots = shiftType === "日班"
    ? ["0830~1230", "1230~1630", "1630~2030"]
    : ["2030~0030", "0030~0430", "0430~0830"];

  return {
    date: dateStr,
    shift: shiftType,
    dutyStaffName: "",
    isLocked: false,
    checklist: inheritedChecklist,
    keys: inheritedKeys,
    keyRemark: inheritedKeyRemark,
    handoverHtml: inheritedHandoverHtml,
    patrolSubtitle: inheritedPatrolSubtitle,
    patrol: timeSlots.map(slot => ({
      timeSlot: slot,
      rwy05L: false,
      rwy05R: false,
      taxiway: "",
      other: "",
      result: "正常"
    })),
    patrolAbnormalNote: "無",
    supervisorReport: {
      civil: "",
      power: "",
      lastEditedBy: "",
      lastEditedAt: ""
    },
    events: {
      closed: [],
      open: inheritedOpenEvents
    },
    eventPhotos: []
  };
}

async function loadPreviousShiftData() {
  if (!confirm("確定要重新從前一班帶入「檢核項目、鑰匙清單、鑰匙備註、常駐交接事項與未結案事件」嗎？")) return;
  showLoader("正在讀取前一班資料...");
  const freshData = await buildNewLogFromPrevious(APP_STATE.currentDate, APP_STATE.currentShift);
  APP_STATE.currentLogData.checklist = freshData.checklist;
  APP_STATE.currentLogData.keys = freshData.keys;
  APP_STATE.currentLogData.keyRemark = freshData.keyRemark;
  APP_STATE.currentLogData.handoverHtml = freshData.handoverHtml;
  APP_STATE.currentLogData.patrolSubtitle = freshData.patrolSubtitle;
  APP_STATE.currentLogData.events.open = freshData.events.open;
  renderLogEditorUI(true);
  hideLoader();
}

// ============================================================================
// === [模組 7] 日誌五大區塊渲染與互動邏輯 ===
// ============================================================================
function renderLogEditorUI(enableEdit) {
  const data = APP_STATE.currentLogData;
  document.getElementById("log-document-title").innerText =
    `桃園國際機場公司工程處值班日誌 (${formatROCDate(data.date)} ${data.shift})`;

  const staffText = data.dutyStaffName ? `本班值班人員：${data.dutyStaffName}` : "本班值班人員：未指定";
  const lockText = data.isLocked ? "｜狀態：已封存鎖定" : "｜狀態：未封存";
  const testModeText = APP_STATE.allowHistoryEdit ? "（測試模式：開放歷史修改）" : "（正式保護模式）";
  document.getElementById("log-staff-lock-meta").innerText = `${staffText} ${lockText} ${testModeText}`;

  const modeBadge = document.getElementById("mode-indicator");
  const saveOptBar = document.getElementById("save-options-bar");

  if (enableEdit) {
    modeBadge.className = "px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800";
    modeBadge.innerText = `編輯模式：${formatROCDate(data.date)} ${data.shift}`;
    saveOptBar.classList.remove("hidden");
    saveOptBar.classList.add("flex");
    document.getElementById("btn-save-log").classList.remove("hidden");
    document.getElementById("chk-update-staff-name").checked = false;
    const lockChk = document.getElementById("chk-lock-shift-log");
    const lockLbl = lockChk?.closest("label");
    const canUnlock = canUserUnlockThisLog(data);
    const isAutoLocked = isShiftAutoLockedByPolicy(data);
    if (lockChk) {
      lockChk.checked = !!(data.isLocked || isAutoLocked);
      lockChk.disabled = !!data.isLocked && !canUnlock;
      if (lockLbl) {
        lockLbl.title = canUnlock
          ? "值班期間內可勾選封存，也可取消勾選並儲存以解除鎖定"
          : "已超過交班時間 30 分鐘，不可解除封存鎖定（僅管理員可處理）";
        lockLbl.classList.toggle("opacity-60", lockChk.disabled);
      }
    }
    document.querySelectorAll(".edit-only-btn").forEach(el => el.classList.remove("hidden"));
    updateAiKeyBadgeStatus();
  } else {
    modeBadge.className = "px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800";
    modeBadge.innerText = data.isLocked
      ? "唯讀瀏覽（本班已封存鎖定）"
      : "唯讀瀏覽模式（請按「進入填報」以開啟編輯）";
    saveOptBar.classList.add("hidden");
    saveOptBar.classList.remove("flex");
    document.getElementById("btn-save-log").classList.add("hidden");
    document.querySelectorAll(".edit-only-btn").forEach(el => el.classList.add("hidden"));
    document.getElementById("chk-edit-panel").classList.add("hidden");
    document.getElementById("key-add-bar").classList.add("hidden");
    document.getElementById("patrol-subtitle-edit-bar").classList.add("hidden");
    document.getElementById("ai-verify-panel").classList.add("hidden");
  }

  renderChecklistItems(enableEdit);
  renderKeysGrid(enableEdit);

  const keyRemarkInput = document.getElementById("key-remark");
  keyRemarkInput.value = data.keyRemark || "";
  keyRemarkInput.disabled = !enableEdit;
  keyRemarkInput.oninput = (e) => {
    data.keyRemark = e.target.value;
    updateWordPageEstimate();
  };
  APP_STATE.lastFocusedCircleInput = keyRemarkInput;

  const handoverEl = document.getElementById("handover-editor");
  handoverEl.innerHTML = data.handoverHtml || CONFIG.DEFAULT_HANDOVER_HTML;
  handoverEl.contentEditable = "false";
  handoverEl.classList.add("bg-slate-100");
  document.getElementById("handover-toolbar").classList.add("hidden");
  document.getElementById("btn-unlock-handover").innerHTML = '<i class="fa-solid fa-lock mr-1"></i>解鎖編輯常駐事項';

  const subText = data.patrolSubtitle || CONFIG.DEFAULT_PATROL_SUBTITLE;
  document.getElementById("patrol-subtitle-display").innerText = subText;
  document.getElementById("patrol-subtitle-input").value = subText;

  const patrolContainer = document.getElementById("patrol-rows-container");
  patrolContainer.innerHTML = "";
  data.patrol.forEach((slotObj, idx) => {
    const card = document.createElement("div");
    card.className = "p-3 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center";
    card.innerHTML = `
      <div class="lg:col-span-2 font-mono font-bold text-sm text-slate-800 bg-white px-3 py-1.5 rounded border text-center">
        ${slotObj.timeSlot}
      </div>
      <div class="lg:col-span-7 flex flex-wrap items-center gap-3 text-sm">
        <label class="inline-flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" ${slotObj.rwy05L ? "checked" : ""} ${!enableEdit ? "disabled" : ""}
            onchange="APP_STATE.currentLogData.patrol[${idx}].rwy05L = this.checked" class="w-4 h-4" />
          <span>跑道 05L/23R</span>
        </label>
        <label class="inline-flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" ${slotObj.rwy05R ? "checked" : ""} ${!enableEdit ? "disabled" : ""}
            onchange="APP_STATE.currentLogData.patrol[${idx}].rwy05R = this.checked" class="w-4 h-4" />
          <span>跑道 05R/23L</span>
        </label>
        <input type="text" value="${escapeHtml(slotObj.taxiway || "")}" ${!enableEdit ? "disabled" : ""}
          placeholder="滑行道（填寫即自動勾選）"
          oninput="APP_STATE.currentLogData.patrol[${idx}].taxiway = this.value"
          class="w-40 px-2 py-1 text-xs border rounded bg-white" />
        <input type="text" value="${escapeHtml(slotObj.other || "")}" ${!enableEdit ? "disabled" : ""}
          placeholder="其他區域（填寫即自動勾選）"
          oninput="APP_STATE.currentLogData.patrol[${idx}].other = this.value"
          class="w-44 px-2 py-1 text-xs border rounded bg-white" />
      </div>
      <div class="lg:col-span-3 flex items-center justify-end gap-2">
        <button type="button" ${!enableEdit ? "disabled" : ""}
          onclick="setPatrolResult(${idx}, '正常')"
          class="px-3 py-1 rounded text-xs font-bold border ${slotObj.result === '正常' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600'}">
          正常
        </button>
        <button type="button" ${!enableEdit ? "disabled" : ""}
          onclick="setPatrolResult(${idx}, '異常')"
          class="px-3 py-1 rounded text-xs font-bold border ${slotObj.result === '異常' ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-slate-600'}">
          異常
        </button>
      </div>
    `;
    patrolContainer.appendChild(card);
  });

  const abnormalInput = document.getElementById("patrol-abnormal-note");
  abnormalInput.value = data.patrolAbnormalNote || "無";
  abnormalInput.disabled = !enableEdit;
  abnormalInput.oninput = (e) => { data.patrolAbnormalNote = e.target.value; };

  const civilArea = document.getElementById("report-civil");
  const powerArea = document.getElementById("report-power");
  civilArea.value = data.supervisorReport?.civil || "";
  powerArea.value = data.supervisorReport?.power || "";
  civilArea.disabled = !enableEdit;
  powerArea.disabled = !enableEdit;

  civilArea.oninput = (e) => {
    data.supervisorReport.civil = e.target.value;
    data.supervisorReport.lastEditedBy = `值班人員：${APP_STATE.userProfile.name}`;
    data.supervisorReport.lastEditedAt = new Date().toLocaleString("zh-TW");
    updateWordPageEstimate();
  };
  powerArea.oninput = (e) => {
    data.supervisorReport.power = e.target.value;
    data.supervisorReport.lastEditedBy = `值班人員：${APP_STATE.userProfile.name}`;
    data.supervisorReport.lastEditedAt = new Date().toLocaleString("zh-TW");
    updateWordPageEstimate();
  };

  const syncMeta = document.getElementById("supervisor-sync-meta");
  syncMeta.innerText = data.supervisorReport?.lastEditedBy
    ? `最後編修：${data.supervisorReport.lastEditedBy} (${data.supervisorReport.lastEditedAt})`
    : "尚未有同步編修紀錄";

  renderIncidentEvents(enableEdit);
  const photoSec = document.getElementById("event-photos-section");
  if (photoSec) {
    photoSec.classList.toggle("hidden", !APP_STATE.enableEventPhotos);
  }
  if (APP_STATE.enableEventPhotos) {
    renderEventPhotos(enableEdit);
  }
  updateWordPageEstimate();
}

function renderChecklistItems(enableEdit) {
  const chkContainer = document.getElementById("checklist-container");
  chkContainer.innerHTML = "";
  const list = APP_STATE.currentLogData.checklist || [];

  list.forEach((item, idx) => {
    const htmlContent = item.labelHtml || escapeHtml(item.label || "");
    const row = document.createElement("div");
    row.className = "flex flex-col sm:flex-row sm:items-center gap-2 bg-white p-2.5 rounded border border-slate-200";

    if (APP_STATE.isChecklistEditing && enableEdit) {
      row.innerHTML = `
        <div contenteditable="true"
          oninput="syncChecklistItemHtml(${idx}, this)"
          class="rich-editor flex-1 px-2.5 py-1.5 text-sm border border-amber-400 rounded bg-white font-medium outline-none focus:ring-2 focus:ring-amber-500">${htmlContent}</div>
        <label class="inline-flex items-center gap-1 text-xs text-slate-600 whitespace-nowrap">
          <input type="checkbox" ${item.hasNote ? "checked" : ""}
            onchange="APP_STATE.currentLogData.checklist[${idx}].hasNote = this.checked" class="w-3.5 h-3.5" />
          <span>補充欄</span>
        </label>
        <button type="button" onclick="removeChecklistItem(${idx})" class="text-rose-600 hover:text-rose-800 px-2 py-1 text-xs font-bold">
          <i class="fa-solid fa-trash-can"></i> 刪除
        </button>
      `;
    } else {
      row.innerHTML = `
        <label class="flex items-start gap-2 text-sm font-medium text-slate-800 flex-1 cursor-pointer">
          <input type="checkbox" ${item.checked ? "checked" : ""} ${!enableEdit ? "disabled" : ""}
            onchange="APP_STATE.currentLogData.checklist[${idx}].checked = this.checked"
            class="mt-1 w-4 h-4 text-sky-600 rounded" />
          <span class="leading-relaxed">${htmlContent}</span>
        </label>
        ${item.hasNote ? `
          <div class="flex items-center gap-1.5 sm:w-80">
            <input type="text" id="chk-note-input-${idx}" value="${escapeHtml(item.note || "")}" ${!enableEdit ? "disabled" : ""}
              placeholder="${escapeHtml(item.placeholder || "補充說明（選填）")}"
              oninput="APP_STATE.currentLogData.checklist[${idx}].note = this.value; updateWordPageEstimate();"
              class="flex-1 min-w-0 px-2.5 py-1 text-xs border rounded bg-slate-50" />
            ${(enableEdit && (item.id === "chk_2" || (item.label || "").includes("航機起降方向"))) ? `
              <button type="button" onclick="applyLatestWeatherToChecklist2(${idx})"
                class="shrink-0 px-2 py-1 bg-sky-100 hover:bg-sky-200 text-sky-800 border border-sky-300 rounded text-[11px] font-bold whitespace-nowrap"
                title="帶入最新桃園機場 METAR 起降方向、能見度、天候與風向">
                <i class="fa-solid fa-cloud-sun mr-0.5"></i>帶入氣象
              </button>
            ` : ""}
          </div>
        ` : ""}
      `;
    }
    chkContainer.appendChild(row);
  });
}

function syncChecklistItemHtml(idx, el) {
  APP_STATE.currentLogData.checklist[idx].labelHtml = el.innerHTML;
  APP_STATE.currentLogData.checklist[idx].label = el.textContent || el.innerText || "";
  updateWordPageEstimate();
}

function toggleChecklistEditMode() {
  APP_STATE.isChecklistEditing = !APP_STATE.isChecklistEditing;
  document.getElementById("chk-edit-panel").classList.toggle("hidden", !APP_STATE.isChecklistEditing);
  const btn = document.getElementById("btn-toggle-chk-edit");
  btn.innerHTML = APP_STATE.isChecklistEditing
    ? '<i class="fa-solid fa-check mr-1"></i>完成檢核項目編輯'
    : '<i class="fa-solid fa-pen-to-square mr-1"></i>編輯檢核項目（增刪改）';
  renderChecklistItems(true);
}

function addChecklistItem() {
  const input = document.getElementById("new-chk-label");
  const label = input.value.trim();
  if (!label) return;
  const hasNote = document.getElementById("new-chk-hasnote").checked;
  APP_STATE.currentLogData.checklist.push({
    id: "chk_" + Date.now(),
    label: label,
    labelHtml: escapeHtml(label),
    hasNote: hasNote,
    placeholder: "補充說明（選填）",
    checked: true,
    note: ""
  });
  input.value = "";
  renderChecklistItems(true);
  updateWordPageEstimate();
}

function removeChecklistItem(idx) {
  if (!confirm("確定要刪除此項接班例行檢核嗎？")) return;
  APP_STATE.currentLogData.checklist.splice(idx, 1);
  renderChecklistItems(true);
  updateWordPageEstimate();
}

function renderKeysGrid(enableEdit) {
  const grid = document.getElementById("keys-grid");
  grid.innerHTML = "";
  const keys = APP_STATE.currentLogData.keys || [];

  const nextSymEl = document.getElementById("next-key-circle-preview");
  if (nextSymEl) nextSymEl.innerText = getNextCircleNumber(keys);

  keys.forEach((k, idx) => {
    const isOk = k.status === "OK";
    const card = document.createElement("div");
    card.className = `p-2.5 rounded-lg border flex items-center justify-between gap-2 ${isOk ? "bg-white border-slate-200" : "bg-rose-50 border-rose-300"}`;

    if (APP_STATE.isKeyListEditing && enableEdit) {
      card.innerHTML = `
        <input type="text" value="${escapeHtml(k.name)}"
          onfocus="setLastFocusedCircleTarget(this)"
          oninput="APP_STATE.currentLogData.keys[${idx}].name = this.value"
          class="flex-1 px-2 py-1 text-xs border rounded bg-white font-medium" />
        <button type="button" onclick="removeKeyItem(${idx})" class="text-rose-600 hover:text-rose-800 px-1.5" title="刪除此鑰匙">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      `;
    } else {
      card.innerHTML = `
        <span class="text-xs font-semibold text-slate-800 leading-snug">${escapeHtml(k.name)}</span>
        <button type="button" ${!enableEdit ? "disabled" : ""}
          onclick="toggleKeyStatus(${idx})"
          class="shrink-0 w-9 h-8 rounded font-extrabold text-base border transition ${
            isOk
              ? "bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100"
              : "bg-rose-600 text-white border-rose-600"
          }">
          ${isOk ? "✓" : "✗"}
        </button>
      `;
    }
    grid.appendChild(card);
  });
}

function toggleKeyStatus(idx) {
  const item = APP_STATE.currentLogData.keys[idx];
  item.status = item.status === "OK" ? "MISSING" : "OK";
  if (item.status === "MISSING") {
    const remarkEl = document.getElementById("key-remark");
    APP_STATE.lastFocusedCircleInput = remarkEl;
    remarkEl.focus();
  }
  renderKeysGrid(true);
}

function toggleKeyListEditMode() {
  APP_STATE.isKeyListEditing = !APP_STATE.isKeyListEditing;
  document.getElementById("key-add-bar").classList.toggle("hidden", !APP_STATE.isKeyListEditing);
  const btn = document.getElementById("btn-toggle-key-edit");
  btn.innerHTML = APP_STATE.isKeyListEditing
    ? '<i class="fa-solid fa-check mr-1"></i>完成鑰匙清單編輯'
    : '<i class="fa-solid fa-pen mr-1"></i>編輯鑰匙清單（增刪項目）';
  renderKeysGrid(true);
  if (APP_STATE.isKeyListEditing) {
    const newKeyInput = document.getElementById("new-key-name");
    APP_STATE.lastFocusedCircleInput = newKeyInput;
    newKeyInput.focus();
  }
}

function getKeyCircleRank(keyItem) {
  const name = String(keyItem?.name || "").trim();
  const circleList = Array.isArray(CONFIG?.CIRCLE_NUMBERS) ? CONFIG.CIRCLE_NUMBERS : [];
  for (let i = 0; i < circleList.length; i++) {
    if (name.startsWith(circleList[i])) return i;
  }
  const leadNumMatch = name.match(/^(\d+)/);
  if (leadNumMatch) {
    const n = parseInt(leadNumMatch[1], 10);
    if (n >= 1 && n <= circleList.length) return n - 1;
    return circleList.length + n;
  }
  return circleList.length + 999;
}

function sortKeysByCircleOrder(keysArray) {
  if (!Array.isArray(keysArray)) return [];
  return keysArray
    .map((item, origIdx) => ({ item, origIdx, rank: getKeyCircleRank(item) }))
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.origIdx - b.origIdx))
    .map(entry => entry.item);
}

function addKeyItem() {
  const input = document.getElementById("new-key-name");
  let rawName = input.value.trim();
  if (!rawName) return;

  const hasCircle = CONFIG.CIRCLE_NUMBERS.some(sym => rawName.startsWith(sym));
  if (!hasCircle) {
    const autoSym = getNextCircleNumber(APP_STATE.currentLogData.keys);
    rawName = `${autoSym}${rawName}`;
  }

  APP_STATE.currentLogData.keys.push({
    id: "k_" + Date.now(),
    name: rawName,
    status: "OK"
  });
  APP_STATE.currentLogData.keys = sortKeysByCircleOrder(APP_STATE.currentLogData.keys);
  input.value = "";
  renderKeysGrid(true);
  updateWordPageEstimate();
}

function removeKeyItem(idx) {
  if (!confirm(`確定要刪除「${APP_STATE.currentLogData.keys[idx].name}」嗎？`)) return;
  APP_STATE.currentLogData.keys.splice(idx, 1);
  APP_STATE.currentLogData.keys = sortKeysByCircleOrder(APP_STATE.currentLogData.keys);
  renderKeysGrid(true);
  updateWordPageEstimate();
}

function toggleHandoverEdit() {
  const el = document.getElementById("handover-editor");
  const toolbar = document.getElementById("handover-toolbar");
  const isLocked = el.contentEditable !== "true";

  el.contentEditable = isLocked ? "true" : "false";
  el.classList.toggle("bg-slate-100", !isLocked);
  toolbar.classList.toggle("hidden", !isLocked);

  document.getElementById("btn-unlock-handover").innerHTML = isLocked
    ? '<i class="fa-solid fa-lock-open mr-1"></i>鎖定常駐事項'
    : '<i class="fa-solid fa-lock mr-1"></i>解鎖編輯常駐事項';
  if (isLocked) el.focus();
}

function execRichCmd(command, value = null) {
  document.execCommand(command, false, value);
  syncHandoverContent();
}

function insertPrefixSymbol(symbol) {
  const el = document.getElementById("handover-editor");
  if (el.contentEditable !== "true") return;
  document.execCommand("insertText", false, symbol);
  syncHandoverContent();
}

function syncHandoverContent() {
  const el = document.getElementById("handover-editor");
  APP_STATE.currentLogData.handoverHtml = el.innerHTML;
  updateWordPageEstimate();
}

function togglePatrolSubtitleEdit() {
  document.getElementById("patrol-subtitle-edit-bar").classList.toggle("hidden");
}

function updatePatrolSubtitle(val) {
  APP_STATE.currentLogData.patrolSubtitle = val;
  document.getElementById("patrol-subtitle-display").innerText = val;
}

function setPatrolResult(idx, res) {
  APP_STATE.currentLogData.patrol[idx].result = res;
  renderLogEditorUI(true);
}

// ============================================================================
// === 監造回報智慧排版 ===
// ============================================================================
function getVisualTextWidth(str) {
  let units = 0;
  for (let i = 0; i < str.length; i++) {
    units += str.charCodeAt(i) > 255 ? 2 : 1;
  }
  return units;
}

function smartFormatCivilReport(raw) {
  if (!raw) return "";
  const rawLines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const resultLines = [];
  let currentSubItems = [];

  const MAX_LINE_UNITS = 102;

  const flushSubItems = () => {
    if (currentSubItems.length === 0) return;
    let lineBuf = "";
    let bufUnits = 0;

    currentSubItems.forEach(item => {
      const itemUnits = getVisualTextWidth(item);
      if (!lineBuf) {
        lineBuf = item;
        bufUnits = itemUnits;
      } else {
        const spacer = "  ";
        if (bufUnits + 2 + itemUnits <= MAX_LINE_UNITS) {
          lineBuf += spacer + item;
          bufUnits += 2 + itemUnits;
        } else {
          resultLines.push(lineBuf);
          lineBuf = item;
          bufUnits = itemUnits;
        }
      }
    });

    if (lineBuf) resultLines.push(lineBuf);
    currentSubItems = [];
  };

  rawLines.forEach(line => {
    if (/^[一二三四五六七八九十]+、/.test(line)) {
      flushSubItems();
      resultLines.push(line.replace(/\s*[：:]\s*$/, "："));
      return;
    }

    let normalizedLine = line
      .replace(/[（\(]\s*(\d+)\s*[）\)]\s*/g, "||($1) ")
      .replace(/\s*[：:]\s*/g, "：");

    const parts = normalizedLine.split("||").map(p => p.trim()).filter(Boolean);

    parts.forEach(part => {
      if (/^\(\d+\)\s/.test(part)) {
        currentSubItems.push(part);
      } else if (currentSubItems.length > 0) {
        const lastIdx = currentSubItems.length - 1;
        const prevText = currentSubItems[lastIdx].replace(/[。．;；\s]+$/, "");
        currentSubItems[lastIdx] = `${prevText}；${part}`;
      } else {
        flushSubItems();
        resultLines.push(part);
      }
    });
  });

  flushSubItems();
  return resultLines.join("\n");
}

function cleanPowerReportText(raw) {
  if (!raw) return "";
  return raw
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .map(line => line.replace(/^(\d+)\s*[\.、\)]\s*/, "$1. "))
    .join("\n");
}

function normalizeToStandardCivilLayout(raw) {
  if (!raw) return "";
  // 將「一、...： (1) ...」拆回獨立行，並將原本接在同行的 `(2) ...` / `(3) ...` 拆回獨立行，再交由 `smartFormatCivilReport` 還原標準排版
  const expanded = String(raw)
    .replace(/(^|\n)([一二三四五六七八九十]+、[^\n：:]*[：:])\s*(\(\d+\))/g, "$1$2\n$3")
    .replace(/\s{2,}(\(\d+\)\s)/g, "\n$1");
  return smartFormatCivilReport(expanded);
}

function autoFormatReport(type) {
  if (type === "civil") {
    const el = document.getElementById("report-civil");
    el.value = normalizeToStandardCivilLayout(el.value);
    APP_STATE.currentLogData.supervisorReport.civil = el.value;
  } else {
    const el = document.getElementById("report-power");
    el.value = cleanPowerReportText(el.value);
    APP_STATE.currentLogData.supervisorReport.power = el.value;
  }
  APP_STATE.currentLogData.supervisorReport.lastEditedBy = `值班人員：${APP_STATE.userProfile.name}`;
  APP_STATE.currentLogData.supervisorReport.lastEditedAt = new Date().toLocaleString("zh-TW");
  updateWordPageEstimate();
}

// 強化排版：
// 將 (1) 接續於前方大項次（例如「一、...：」）後方同一行開始排列，不另起新行；
// 若 (2) 或 (3) 接續後會超過日誌寬度，則自動換行另起一行。
// 同時確保重複點擊強化排版時不會把已換行的 (3) 錯誤拉回前一行。
function smartFormatCivilReportEnhanced(raw) {
  if (!raw) return "";
  const rawLines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const resultLines = [];
  const MAX_LINE_UNITS = 102;

  let lineBuf = "";
  let bufUnits = 0;
  let attachSubToMajorLine = false;

  const flushLineBuf = () => {
    if (lineBuf) {
      resultLines.push(lineBuf);
      lineBuf = "";
      bufUnits = 0;
    }
    attachSubToMajorLine = false;
  };

  rawLines.forEach(line => {
    if (/^[一二三四五六七八九十]+、/.test(line)) {
      flushLineBuf();
      const majorHeading = line.replace(/\s*[：:]\s*$/, "：");
      lineBuf = majorHeading;
      bufUnits = getVisualTextWidth(majorHeading);
      attachSubToMajorLine = true;
      return;
    }

    const normalizedLine = line
      .replace(/[（\(]\s*(\d+)\s*[）\)]\s*/g, "||($1) ")
      .replace(/\s*[：:]\s*/g, "：");

    const parts = normalizedLine.split("||").map(p => p.trim()).filter(Boolean);

    parts.forEach(part => {
      const subMatch = part.match(/^\((\d+)\)\s*(.*)$/);
      if (subMatch) {
        const subNum = Number(subMatch[1]);
        const subBody = subMatch[2].trim();
        const subToken = `(${subNum}) ${subBody}`;
        const tokenUnits = getVisualTextWidth(subToken);

        if (attachSubToMajorLine && lineBuf) {
          const spacer = "  ";
          lineBuf = `${lineBuf}${spacer}${subToken}`;
          bufUnits = getVisualTextWidth(lineBuf);
          attachSubToMajorLine = false;
        } else if (!lineBuf) {
          lineBuf = subToken;
          bufUnits = tokenUnits;
        } else {
          const spacer = "  ";
          const canFitCurrentRow = (bufUnits + 2 + tokenUnits <= MAX_LINE_UNITS);
          if (canFitCurrentRow) {
            lineBuf = `${lineBuf}${spacer}${subToken}`;
            bufUnits += 2 + tokenUnits;
          } else {
            resultLines.push(lineBuf);
            lineBuf = subToken;
            bufUnits = tokenUnits;
          }
        }
      } else if (lineBuf && !attachSubToMajorLine && !/^[一二三四五六七八九十]+、/.test(lineBuf)) {
        const prevText = lineBuf.replace(/[。．;；\s]+$/, "");
        lineBuf = `${prevText}；${part}`;
        bufUnits = getVisualTextWidth(lineBuf);
      } else {
        flushLineBuf();
        lineBuf = part;
        bufUnits = getVisualTextWidth(part);
      }
    });
  });

  flushLineBuf();

  // 二次整理：若某一行同時包含多個 `(數字) ` 子項且已超過日誌寬度，將超寬的子項拆至下一行
  const finalLines = [];
  resultLines.forEach(l => {
    const tokens = l.split(/\s{2,}(?=\(\d+\)\s)/).map(t => t.trim()).filter(Boolean);
    if (tokens.length <= 1) {
      finalLines.push(l);
      return;
    }
    let cur = tokens[0];
    let curW = getVisualTextWidth(cur);
    for (let i = 1; i < tokens.length; i++) {
      const tok = tokens[i];
      const tokW = getVisualTextWidth(tok);
      if (curW + 2 + tokW <= MAX_LINE_UNITS) {
        cur = `${cur}  ${tok}`;
        curW += 2 + tokW;
      } else {
        finalLines.push(cur);
        cur = tok;
        curW = tokW;
      }
    }
    if (cur) finalLines.push(cur);
  });

  return finalLines.join("\n");
}

function enhancedFormatCivilReport() {
  const el = document.getElementById("report-civil");
  if (!el) return;
  el.value = smartFormatCivilReportEnhanced(el.value);
  APP_STATE.currentLogData.supervisorReport.civil = el.value;
  APP_STATE.currentLogData.supervisorReport.lastEditedBy = `值班人員：${APP_STATE.userProfile.name}`;
  APP_STATE.currentLogData.supervisorReport.lastEditedAt = new Date().toLocaleString("zh-TW");
  updateWordPageEstimate();
}

// ============================================================================
// === AI 智慧文字辨識工作區（僅保留文字辨識＋逾時精簡＋本機保底切分） ===
// ============================================================================
let AI_SCAN_STATE = {
  activeMode: "text"
};

function switchAiInputMode(mode) {
  AI_SCAN_STATE.activeMode = "text";
  setTimeout(() => document.getElementById("ai-raw-text-input")?.focus(), 50);
}

function getEffectiveGeminiApiKey() {
  const localKey = (localStorage.getItem(LOCAL_OVERRIDE_GEMINI_KEY) || "").trim();
  if (localKey) return localKey;
  return (APP_STATE.sharedGeminiApiKey || "").trim();
}

function updateAiKeyBadgeStatus() {
  const badge = document.getElementById("ai-firebase-key-badge");
  if (!badge) return;
  const localKey = (localStorage.getItem(LOCAL_OVERRIDE_GEMINI_KEY) || "").trim();
  const sharedKey = (APP_STATE.sharedGeminiApiKey || "").trim();
  if (localKey) {
    badge.innerText = "使用本機臨時金鑰";
    badge.className = "text-[11px] px-2 py-0.5 rounded-full font-bold bg-amber-100 text-amber-800";
  } else if (sharedKey) {
    badge.innerText = "雲端共用金鑰已就緒";
    badge.className = "text-[11px] px-2 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-800";
  } else {
    badge.innerText = "尚未設定金鑰";
    badge.className = "text-[11px] px-2 py-0.5 rounded-full font-bold bg-rose-100 text-rose-800";
  }
}

function toggleLocalKeyOverride() {
  const bar = document.getElementById("local-key-override-bar");
  bar.classList.toggle("hidden");
  document.getElementById("local-gemini-key-input").value = localStorage.getItem(LOCAL_OVERRIDE_GEMINI_KEY) || "";
}

function saveLocalOverrideKey() {
  const val = document.getElementById("local-gemini-key-input").value.trim();
  if (!val) {
    alert("請先貼上 API Key！");
    return;
  }
  localStorage.setItem(LOCAL_OVERRIDE_GEMINI_KEY, val);
  updateAiKeyBadgeStatus();
  document.getElementById("local-key-override-bar").classList.add("hidden");
  alert("已套用本機臨時金鑰！");
}

function clearLocalOverrideKey() {
  localStorage.removeItem(LOCAL_OVERRIDE_GEMINI_KEY);
  document.getElementById("local-gemini-key-input").value = "";
  updateAiKeyBadgeStatus();
  document.getElementById("local-key-override-bar").classList.add("hidden");
  alert("已恢復使用 Firebase 雲端共用金鑰！");
}

function initAiPasteListener() {
  updateAiKeyBadgeStatus();
}

async function getAvailableGeminiModels(apiKey) {
  const blockedPatterns = [
    "tts",
    "image",
    "imagen",
    "veo",
    "lyria",
    "transcribe",
    "embedding",
    "aqa",
    "bison",
    "gecko",
    "computer-use",
    "gemma",
    "antigravity"
  ];

  const isExcluded = (name) => {
    const lower = String(name || "").toLowerCase();
    return blockedPatterns.some(pat => lower.includes(pat));
  };

  const fallbackModels = [
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-flash-latest",
    "gemini-flash-lite-latest",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite"
  ];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    let res;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`, {
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
    const data = await res.json();
    if (res.ok && Array.isArray(data.models)) {
      const valid = data.models
        .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
        .map(m => m.name.replace(/^models\//, ""))
        .filter(name => !isExcluded(name));

      const priority = [
        "gemini-3.5-flash",
        "gemini-3.5-flash-lite",
        "gemini-3.6-flash",
        "gemini-3.7-flash",
        "gemini-3.8-flash",
        "gemini-flash-latest",
        "gemini-flash-lite-latest",
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite"
      ];
      const sorted = [];
      priority.forEach(p => {
        if (valid.includes(p) && !sorted.includes(p)) sorted.push(p);
      });
      valid.forEach(name => {
        if (!sorted.includes(name)) sorted.push(name);
      });
      if (sorted.length > 0) return sorted.slice(0, 5);
    }
  } catch (_) {}
  return fallbackModels;
}

// 本機快速規則保底整理：當 AI 逾時或伺服器忙碌時，依關鍵字與編號拆解「已結案／未結案」
function fallbackParseEventsLocally(rawText) {
  const closed = [];
  const open = [];
  let section = "open";

  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  lines.forEach(line => {
    if (/^已結案\s*[：:：]?$/.test(line)) {
      section = "closed";
      return;
    }
    if (/^未結案\s*[：:：]?$/.test(line)) {
      section = "open";
      return;
    }

    let cleaned = line.replace(/^\d+[\.\、\)]\s*/, "").trim();
    if (!cleaned) return;

    let targetSection = section;
    if (/^已結案\s*[：:：]/.test(cleaned)) {
      targetSection = "closed";
      cleaned = cleaned.replace(/^已結案\s*[：:：]\s*/, "").trim();
    } else if (/^未結案\s*[：:：]/.test(cleaned)) {
      targetSection = "open";
      cleaned = cleaned.replace(/^未結案\s*[：:：]\s*/, "").trim();
    }

    if (!cleaned) return;
    if (targetSection === "closed") {
      closed.push(cleaned);
    } else {
      open.push(cleaned.startsWith("(續前班)") ? cleaned : `(續前班)${cleaned}`);
    }
  });

  return { closed, open };
}

async function callGeminiJsonModel(apiKey, partsPayload, onProgress) {
  const candidateModels = await getAvailableGeminiModels(apiKey);

  for (let i = 0; i < candidateModels.length; i++) {
    const modelName = candidateModels[i];
    if (onProgress) onProgress("AI 辨識中", i + 1, candidateModels.length);

    for (let retry = 0; retry < 1; retry++) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 28000);
        let response;
        try {
          response = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              contents: [{ parts: partsPayload }],
              generationConfig: {
                temperature: 0.1,
                maxOutputTokens: 8192,
                response_mime_type: "application/json"
              }
            })
          });
        } finally {
          clearTimeout(timeoutId);
        }

        const data = await response.json();
        if (!response.ok || data.error) {
          const msg = data.error?.message || `HTTP ${response.status}`;
          if (response.status === 429 || response.status === 503 || /high demand|quota|rate|unavailable/i.test(msg)) {
            break;
          }
          break;
        }

        let rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
        rawText = rawText.replace(/```json/gi, "").replace(/```/g, "").trim();
        return { parsed: JSON.parse(rawText), isFallback: false };
      } catch (_) {
        break;
      }
    }
  }

  return { parsed: null, isFallback: true };
}

function buildEventExtractionPrompt(extraText = "") {
  let base =
    "你是繁體中文值班日誌事件整理器，請將「臨時通報事件」整理為純 JSON，不要包含 markdown 標記。\n" +
    '格式：{"closed":["已結案事件1"],"open":["未結案事件1"]}\n' +
    "規則：1. 去除開頭編號或已結案/未結案標題。2. 缺少日期、時間、通報單位或進度時補「(未填寫)」。3. 無資料則回傳 []。";

  if (extraText) {
    base += "\n\n原始文字：\n" + extraText;
  }
  return base;
}

function applyParsedEventsToVerifyPanel(parsedResult, usedFallback = false) {
  const closedItems = (Array.isArray(parsedResult.closed) ? parsedResult.closed : [])
    .map(t => String(t || "").replace(/^\d+[\.\、\)]\s*/, "").trim())
    .filter(Boolean);

  const openItems = (Array.isArray(parsedResult.open) ? parsedResult.open : [])
    .map(t => {
      const cleanT = String(t || "").replace(/^\d+[\.\、\)]\s*/, "").trim();
      if (!cleanT) return "";
      return cleanT.startsWith("(續前班)") ? cleanT : `(續前班)${cleanT}`;
    })
    .filter(Boolean);

  APP_STATE.pendingAiEvents = { closed: closedItems, open: openItems };
  document.getElementById("ai-model-used-tag").innerText = usedFallback ? "本機保底整理（AI 忙碌，請人工校對）" : "";
  document.getElementById("ai-json-editor").value = JSON.stringify(APP_STATE.pendingAiEvents, null, 2);
  renderAiVerifyCards();
  switchAiResultTab("card");
  document.getElementById("ai-verify-panel").classList.remove("hidden");
}

async function startAiTextParseScan() {
  const rawTextInput = (document.getElementById("ai-raw-text-input")?.value || "").trim();
  if (!rawTextInput) {
    alert("請先在文字框中貼上要辨識的通報事件內容！");
    document.getElementById("ai-raw-text-input")?.focus();
    return;
  }

  const btn = document.getElementById("btn-start-ai-text-scan");
  const btnTxt = document.getElementById("btn-ai-text-scan-text");
  const hintEl = document.getElementById("ai-text-status-hint");
  btn.disabled = true;
  btnTxt.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> AI 辨識中`;
  if (hintEl) hintEl.innerText = "AI 辨識中，若伺服器忙碌將自動改用本機保底整理...";

  const apiKey = getEffectiveGeminiApiKey();
  let parsedResult = null;
  let usedFallback = false;

  if (apiKey) {
    const promptText = buildEventExtractionPrompt(rawTextInput);
    const resObj = await callGeminiJsonModel(apiKey, [{ text: promptText }], () => {
      btnTxt.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> AI 辨識中`;
    });
    if (resObj && resObj.parsed) {
      parsedResult = resObj.parsed;
    }
  }

  if (!parsedResult) {
    parsedResult = fallbackParseEventsLocally(rawTextInput);
    usedFallback = true;
  }

  btn.disabled = false;
  btnTxt.innerHTML = `<i class="fa-solid fa-wand-magic-sparkles"></i> 開始解析貼上文字`;
  if (hintEl) {
    hintEl.innerText = usedFallback
      ? "AI 服務目前忙碌，已自動以本機保底拆解完成，請於下方校對後匯入。"
      : "已完成文字辨識，請於下方校對後匯入。";
  }

  applyParsedEventsToVerifyPanel(parsedResult, usedFallback);
}

function switchAiResultTab(tab) {
  const cardWrap = document.getElementById("ai-verify-cards");
  const jsonWrap = document.getElementById("ai-verify-json-wrap");
  const btnCard = document.getElementById("ai-tab-card");
  const btnJson = document.getElementById("ai-tab-json");

  if (tab === "card") {
    cardWrap.classList.remove("hidden");
    jsonWrap.classList.add("hidden");
    btnCard.className = "px-2.5 py-1 rounded bg-white text-indigo-900 shadow";
    btnJson.className = "px-2.5 py-1 rounded text-slate-500 hover:text-slate-800";
  } else {
    cardWrap.classList.add("hidden");
    jsonWrap.classList.remove("hidden");
    btnCard.className = "px-2.5 py-1 rounded text-slate-500 hover:text-slate-800";
    btnJson.className = "px-2.5 py-1 rounded bg-white text-indigo-900 shadow";
  }
}

function syncAiFromRawJson() {
  try {
    const parsed = JSON.parse(document.getElementById("ai-json-editor").value);
    if (parsed && Array.isArray(parsed.closed) && Array.isArray(parsed.open)) {
      APP_STATE.pendingAiEvents = parsed;
      renderAiVerifyCards();
    }
  } catch (_) {}
}

function renderAiVerifyCards() {
  const box = document.getElementById("ai-verify-cards");
  if (!box || !APP_STATE.pendingAiEvents) return;
  box.innerHTML = "";

  const { closed, open } = APP_STATE.pendingAiEvents;
  if (closed.length === 0 && open.length === 0) {
    box.innerHTML = `<p class="text-xs text-slate-500">未偵測到任何通報事件文字。</p>`;
    return;
  }

  closed.forEach((txt, idx) => {
    const row = document.createElement("div");
    row.className = "flex items-start gap-2 bg-emerald-50 border border-emerald-200 p-2 rounded-lg";
    row.innerHTML = `
      <span class="px-1.5 py-0.5 bg-emerald-600 text-white text-[10px] font-bold rounded mt-1 shrink-0">已結案</span>
      <textarea rows="2" oninput="APP_STATE.pendingAiEvents.closed[${idx}] = this.value; document.getElementById('ai-json-editor').value = JSON.stringify(APP_STATE.pendingAiEvents, null, 2);"
        class="flex-1 text-xs p-1.5 border rounded bg-white">${escapeHtml(txt)}</textarea>
      <button type="button" onclick="APP_STATE.pendingAiEvents.closed.splice(${idx}, 1); renderAiVerifyCards(); document.getElementById('ai-json-editor').value = JSON.stringify(APP_STATE.pendingAiEvents, null, 2);" class="text-rose-500 hover:text-rose-700 p-1 text-xs">
        <i class="fa-solid fa-trash"></i>
      </button>
    `;
    box.appendChild(row);
  });

  open.forEach((txt, idx) => {
    const row = document.createElement("div");
    row.className = "flex items-start gap-2 bg-rose-50 border border-rose-200 p-2 rounded-lg";
    row.innerHTML = `
      <span class="px-1.5 py-0.5 bg-rose-600 text-white text-[10px] font-bold rounded mt-1 shrink-0">未結案</span>
      <textarea rows="2" oninput="APP_STATE.pendingAiEvents.open[${idx}] = this.value; document.getElementById('ai-json-editor').value = JSON.stringify(APP_STATE.pendingAiEvents, null, 2);"
        class="flex-1 text-xs p-1.5 border rounded bg-white">${escapeHtml(txt)}</textarea>
      <button type="button" onclick="APP_STATE.pendingAiEvents.open.splice(${idx}, 1); renderAiVerifyCards(); document.getElementById('ai-json-editor').value = JSON.stringify(APP_STATE.pendingAiEvents, null, 2);" class="text-rose-500 hover:text-rose-700 p-1 text-xs">
        <i class="fa-solid fa-trash"></i>
      </button>
    `;
    box.appendChild(row);
  });
}

function closeAiVerifyPanel() {
  APP_STATE.pendingAiEvents = null;
  document.getElementById("ai-verify-panel").classList.add("hidden");
}

function confirmImportAiEvents() {
  if (!APP_STATE.pendingAiEvents) return;
  const { closed, open } = APP_STATE.pendingAiEvents;

  closed.forEach(t => {
    if (t.trim()) {
      APP_STATE.currentLogData.events.closed.push({ id: "evt_" + Date.now() + Math.random(), text: t.trim() });
    }
  });
  open.forEach(t => {
    if (t.trim()) {
      APP_STATE.currentLogData.events.open.push({ id: "evt_" + Date.now() + Math.random(), text: t.trim() });
    }
  });

  closeAiVerifyPanel();
  renderIncidentEvents(true);
  updateWordPageEstimate();
}

function toggleCustomUnit() {
  const val = document.getElementById("evt-unit-select").value;
  document.getElementById("evt-unit-custom-wrap").classList.toggle("hidden", val !== "CUSTOM");
}

function addIncidentEvent() {
  const datePart = document.getElementById("evt-date").value.trim() || "(未填寫)";
  const timeRaw = document.getElementById("evt-time").value.trim().replace(/L$/i, "");
  const timeWithL = timeRaw ? `${timeRaw}L` : "(未填寫)";
  const unitSel = document.getElementById("evt-unit-select").value;
  const unitPart = (unitSel === "CUSTOM" ? document.getElementById("evt-unit-custom").value.trim() : unitSel) || "(未填寫)";
  const descPart = document.getElementById("evt-desc").value.trim() || "(未填寫)";
  const statusPart = document.getElementById("evt-status").value.trim() || "(未填寫)";
  const notePart = (document.getElementById("evt-note")?.value || "").trim();
  const category = document.getElementById("evt-category").value;
  const addPrevPrefix = document.getElementById("evt-prefix-prev")?.checked;

  const prefix = addPrevPrefix ? "(續前班)" : "";
  const sentence = `${prefix}${datePart} ${timeWithL}，${unitPart}通報，${descPart}，${statusPart}。`;

  APP_STATE.currentLogData.events[category].push({
    id: "evt_" + Date.now(),
    text: sentence,
    note: notePart
  });

  document.getElementById("evt-desc").value = "";
  document.getElementById("evt-status").value = "";
  if (document.getElementById("evt-note")) {
    document.getElementById("evt-note").value = "";
  }
  if (document.getElementById("evt-prefix-prev")) {
    document.getElementById("evt-prefix-prev").checked = false;
  }
  renderIncidentEvents(true);
  updateWordPageEstimate();
}

function toggleEventPrevPrefix(category, idx) {
  const item = APP_STATE.currentLogData.events[category][idx];
  if (!item) return;
  if (item.text.startsWith("(續前班)")) {
    item.text = item.text.replace(/^\(續前班\)\s*/, "");
  } else {
    item.text = `(續前班)${item.text}`;
  }
  renderIncidentEvents(true);
  updateWordPageEstimate();
}

function showOpenEventHoverPopup(rowEl, noteText) {
  if (!rowEl || !noteText) return;
  let tip = rowEl.querySelector(".open-event-hover-tooltip");
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "open-event-hover-tooltip hidden sm:block absolute left-4 -top-2 -translate-y-full z-30 max-w-md bg-slate-900 text-amber-200 border border-amber-400/80 rounded-lg px-3 py-2 text-xs font-medium shadow-xl pointer-events-none";
    tip.innerHTML = `<div class="text-[10px] font-bold text-amber-400 mb-0.5"><i class="fa-solid fa-comment-dots mr-1"></i>通報方式／交接備註（僅供內部查閱，不列入日誌）</div><div class="open-event-hover-body whitespace-pre-wrap leading-relaxed"></div>`;
    rowEl.appendChild(tip);
  }
  const bodyEl = tip.querySelector(".open-event-hover-body");
  if (bodyEl) bodyEl.innerText = noteText;
  tip.classList.remove("hidden");
}

function hideOpenEventHoverPopup(rowEl) {
  const tip = rowEl?.querySelector(".open-event-hover-tooltip");
  if (tip) tip.classList.add("hidden");
}

function hideAllEventHoverPopups(exceptEl = null) {
  document.querySelectorAll(".event-hover-tooltip").forEach(tip => {
    if (!exceptEl || !exceptEl.contains(tip)) {
      tip.classList.add("hidden");
    }
  });
}

function showEventHoverPopup(rowEl, noteText) {
  if (!rowEl || !noteText) return;
  hideAllEventHoverPopups(rowEl);
  let tip = rowEl.querySelector(".event-hover-tooltip");
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "event-hover-tooltip hidden absolute left-4 top-0 -translate-y-full z-40 max-w-md bg-slate-900 text-amber-200 border border-amber-400/80 rounded-lg px-3 py-2 text-xs font-medium shadow-xl pointer-events-none";
    tip.innerHTML = `<div class="text-[10px] font-bold text-amber-400 mb-0.5"><i class="fa-solid fa-comment-dots mr-1"></i>通報方式／交接備註（僅供內部查閱，不列入日誌）</div><div class="event-hover-body whitespace-pre-wrap leading-relaxed"></div>`;
    rowEl.appendChild(tip);
  }
  const bodyEl = tip.querySelector(".event-hover-body");
  if (bodyEl) bodyEl.innerText = noteText;
  tip.classList.remove("hidden");
}

function hideEventHoverPopup(rowEl) {
  const tip = rowEl?.querySelector(".event-hover-tooltip");
  if (tip) {
    tip.classList.add("hidden");
  }
}

function isTouchOrTabletDevice() {
  return (typeof window !== "undefined") && (
    (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
    ("ontouchstart" in window) ||
    (navigator.maxTouchPoints && navigator.maxTouchPoints > 0 && window.innerWidth <= 1366)
  );
}

function bindEventNoteInteractions(rowEl, noteStr) {
  const cleanNote = String(noteStr || "").trim();
  if (!rowEl || !cleanNote) return;

  rowEl.onmouseenter = () => {
    if (!isTouchOrTabletDevice()) {
      showEventHoverPopup(rowEl, cleanNote);
    }
  };
  rowEl.onmouseleave = () => {
    hideEventHoverPopup(rowEl);
  };
  rowEl.onclick = (e) => {
    if (!isTouchOrTabletDevice()) return;
    if (e.target.closest("textarea, button, input, select, a")) return;
    const existing = rowEl.querySelector(".event-hover-tooltip");
    const isVisible = existing && !existing.classList.contains("hidden");
    if (isVisible) {
      hideEventHoverPopup(rowEl);
    } else {
      showEventHoverPopup(rowEl, cleanNote);
    }
  };
}

function hideAllEventHoverPopups(exceptEl = null) {
  document.querySelectorAll(".event-hover-tooltip").forEach(tip => {
    if (!exceptEl || !exceptEl.contains(tip)) {
      tip.classList.add("hidden");
    }
  });
}

function showEventHoverPopup(rowEl, noteText) {
  if (!rowEl || !noteText) return;
  hideAllEventHoverPopups(rowEl);
  let tip = rowEl.querySelector(".event-hover-tooltip");
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "event-hover-tooltip hidden absolute left-4 top-0 -translate-y-full z-40 max-w-md bg-slate-900 text-amber-200 border border-amber-400/80 rounded-lg px-3 py-2 text-xs font-medium shadow-xl pointer-events-none";
    tip.innerHTML = `<div class="text-[10px] font-bold text-amber-400 mb-0.5"><i class="fa-solid fa-comment-dots mr-1"></i>通報方式／交接備註（僅供內部查閱，不列入日誌）</div><div class="event-hover-body whitespace-pre-wrap leading-relaxed"></div>`;
    rowEl.appendChild(tip);
  }
  const bodyEl = tip.querySelector(".event-hover-body");
  if (bodyEl) bodyEl.innerText = noteText;
  tip.classList.remove("hidden");
}

function hideEventHoverPopup(rowEl) {
  const tip = rowEl?.querySelector(".event-hover-tooltip");
  if (tip) {
    tip.classList.add("hidden");
  }
}

function isTouchOrTabletDevice() {
  return (typeof window !== "undefined") && (
    (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
    ("ontouchstart" in window) ||
    (navigator.maxTouchPoints && navigator.maxTouchPoints > 0 && window.innerWidth <= 1366)
  );
}

function bindEventNoteInteractions(rowEl, category, idx) {
  if (!rowEl) return;
  const getNote = () => String(APP_STATE.currentLogData?.events?.[category]?.[idx]?.note || "").trim();

  rowEl.onmouseenter = () => {
    const cleanNote = getNote();
    if (!cleanNote) return;
    if (!isTouchOrTabletDevice()) {
      showEventHoverPopup(rowEl, cleanNote);
    }
  };
  rowEl.onmouseleave = () => {
    hideEventHoverPopup(rowEl);
  };
  rowEl.onclick = (e) => {
    const cleanNote = getNote();
    if (!cleanNote) return;
    if (!isTouchOrTabletDevice()) return;
    if (e.target.closest("textarea, button, input, select, a")) return;
    const existing = rowEl.querySelector(".event-hover-tooltip");
    const isVisible = existing && !existing.classList.contains("hidden");
    if (isVisible) {
      hideEventHoverPopup(rowEl);
    } else {
      showEventHoverPopup(rowEl, cleanNote);
    }
  };
}

function editEventInternalNote(category, idx) {
  const evt = APP_STATE.currentLogData?.events?.[category]?.[idx];
  if (!evt) return;
  const currentNote = String(evt.note || "");
  const input = prompt(
    "請輸入此筆事件的內部備註（僅供內部查閱與交接，不會列入值班日誌或 Word 匯出）：",
    currentNote
  );
  if (input === null) return;
  evt.note = input.trim();
  renderIncidentEvents(true);
}

function clearEventInternalNote(category, idx) {
  const evt = APP_STATE.currentLogData?.events?.[category]?.[idx];
  if (!evt) return;
  evt.note = "";
  renderIncidentEvents(true);
}

function renderIncidentEvents(enableEdit) {
  hideAllEventHoverPopups();
  const closedList = document.getElementById("events-closed-list");
  const openList = document.getElementById("events-open-list");
  closedList.innerHTML = "";
  openList.innerHTML = "";

  const closedArr = APP_STATE.currentLogData.events.closed || [];
  const openArr = APP_STATE.currentLogData.events.open || [];

  if (closedArr.length === 0) closedList.innerHTML = `<p class="text-xs text-slate-400">無已結案事件</p>`;
  closedArr.forEach((evt, idx) => {
    const noteStr = String(evt.note || "").trim();
    const row = document.createElement("div");
    row.className = "relative flex flex-col sm:flex-row sm:items-stretch gap-2 bg-emerald-50/60 border border-emerald-200 p-2 rounded-lg transition";
    bindEventNoteInteractions(row, "closed", idx);
    row.innerHTML = `
      <div class="flex items-stretch gap-2 flex-1 min-w-0">
        <span class="text-xs font-bold text-emerald-700 mt-1.5 shrink-0">${idx + 1}.</span>
        <div class="flex-1 min-w-0 flex flex-col justify-between gap-1">
          <textarea rows="${noteStr ? "4" : "3"}" ${!enableEdit ? "disabled" : ""}
            onfocus="hideEventHoverPopup(this.closest('.relative'))"
            oninput="APP_STATE.currentLogData.events.closed[${idx}].text = this.value; updateWordPageEstimate();"
            class="w-full flex-1 text-sm p-2 border rounded bg-white leading-relaxed">${escapeHtml(evt.text)}</textarea>
          ${noteStr ? `<div class="text-[11px] text-amber-800 bg-amber-50/90 border border-amber-200/80 rounded px-2 py-0.5 inline-flex items-center gap-1 self-start"><i class="fa-solid fa-circle-info text-amber-600"></i><span>內部備註：${escapeHtml(noteStr)}（滑鼠移入或點按可浮動查看，不列入日誌）</span></div>` : ""}
        </div>
      </div>
      ${enableEdit ? `
        <div class="flex sm:flex-col gap-1 justify-end shrink-0">
          <button type="button" onclick="editEventInternalNote('closed', ${idx})" class="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold rounded whitespace-nowrap">
            <i class="fa-solid fa-comment-dots mr-1"></i>${noteStr ? "修改備註" : "新增備註"}
          </button>
          ${noteStr ? `
            <button type="button" onclick="clearEventInternalNote('closed', ${idx})" class="px-2.5 py-1 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold rounded whitespace-nowrap">
              <i class="fa-solid fa-eraser mr-1"></i>清除備註
            </button>
          ` : ""}
          <button type="button" onclick="moveEventToOpen(${idx})" class="px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-300 text-xs font-bold rounded whitespace-nowrap">
            <i class="fa-solid fa-rotate-left mr-1"></i>移至未結案
          </button>
          <button type="button" onclick="deleteEvent('closed', ${idx})" class="px-2.5 py-1 bg-slate-200 hover:bg-rose-600 hover:text-white text-slate-700 text-xs rounded">
            刪除
          </button>
        </div>
      ` : ""}
    `;
    closedList.appendChild(row);
  });

  if (openArr.length === 0) openList.innerHTML = `<p class="text-xs text-slate-400">無未結案事件</p>`;
  openArr.forEach((evt, idx) => {
    const hasPrefix = evt.text.startsWith("(續前班)");
    const noteStr = String(evt.note || "").trim();
    const row = document.createElement("div");
    row.className = "relative flex flex-col sm:flex-row sm:items-stretch gap-2 bg-rose-50/50 border border-rose-200 p-2 rounded-lg transition";
    bindEventNoteInteractions(row, "open", idx);
    row.innerHTML = `
      <div class="flex items-stretch gap-2 flex-1 min-w-0">
        <span class="text-xs font-bold text-rose-700 mt-1.5 shrink-0">${idx + 1}.</span>
        <div class="flex-1 min-w-0 flex flex-col justify-between gap-1">
          <textarea rows="${noteStr ? "4" : "3"}" ${!enableEdit ? "disabled" : ""}
            onfocus="hideEventHoverPopup(this.closest('.relative'))"
            oninput="APP_STATE.currentLogData.events.open[${idx}].text = this.value; updateWordPageEstimate();"
            class="w-full flex-1 text-sm p-2 border rounded bg-white leading-relaxed">${escapeHtml(evt.text)}</textarea>
          ${noteStr ? `<div class="text-[11px] text-amber-800 bg-amber-50/90 border border-amber-200/80 rounded px-2 py-0.5 inline-flex items-center gap-1 self-start"><i class="fa-solid fa-circle-info text-amber-600"></i><span>內部備註：${escapeHtml(noteStr)}（滑鼠移入或點按可浮動查看，不列入日誌）</span></div>` : ""}
        </div>
      </div>
      ${enableEdit ? `
        <div class="flex sm:flex-col gap-1 justify-end shrink-0">
          <button type="button" onclick="editEventInternalNote('open', ${idx})" class="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold rounded whitespace-nowrap">
            <i class="fa-solid fa-comment-dots mr-1"></i>${noteStr ? "修改備註" : "新增備註"}
          </button>
          ${noteStr ? `
            <button type="button" onclick="clearEventInternalNote('open', ${idx})" class="px-2.5 py-1 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold rounded whitespace-nowrap">
              <i class="fa-solid fa-eraser mr-1"></i>清除備註
            </button>
          ` : ""}
          <button type="button" onclick="toggleEventPrevPrefix('open', ${idx})" class="px-2.5 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-xs font-bold rounded whitespace-nowrap">
            ${hasPrefix ? "移除(續前班)" : "+ 加上(續前班)"}
          </button>
          <button type="button" onclick="moveEventToClosed(${idx})" class="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded whitespace-nowrap">
            <i class="fa-solid fa-check mr-1"></i>移至已結案
          </button>
          <button type="button" onclick="deleteEvent('open', ${idx})" class="px-2.5 py-1 bg-slate-200 hover:bg-rose-600 hover:text-white text-slate-700 text-xs rounded">
            刪除
          </button>
        </div>
      ` : ""}
    `;
    openList.appendChild(row);
  });
}

function moveEventToClosed(idx) {
  const [item] = APP_STATE.currentLogData.events.open.splice(idx, 1);
  if (!item) return;
  item.text = item.text.replace(/^\(續前班\)\s*/, "");
  APP_STATE.currentLogData.events.closed.push(item);
  renderIncidentEvents(true);
  updateWordPageEstimate();
}

function moveEventToOpen(idx) {
  const [item] = APP_STATE.currentLogData.events.closed.splice(idx, 1);
  if (!item) return;
  const cleanText = String(item.text || "").trim();
  item.text = cleanText.startsWith("(續前班)") ? cleanText : `(續前班)${cleanText}`;
  APP_STATE.currentLogData.events.open.push(item);
  renderIncidentEvents(true);
  updateWordPageEstimate();
}

function applyEventSearchDatePreset(days) {
  const startEl = document.getElementById("evt-search-start-date");
  const endEl = document.getElementById("evt-search-end-date");
  const today = getTodayStr();
  if (endEl) endEl.value = today;
  if (startEl) startEl.value = getDaysAgoStr(Math.max(0, Number(days || 7) - 1));
}

function clearEventSearchDateRange() {
  const startEl = document.getElementById("evt-search-start-date");
  const endEl = document.getElementById("evt-search-end-date");
  if (startEl) startEl.value = "";
  if (endEl) endEl.value = "";
}

function renderIncidentEventSearchMatches() {
  const resBox = document.getElementById("evt-history-search-results");
  const statusEl = document.getElementById("evt-search-status");
  const sortOrder = document.getElementById("evt-search-sort")?.value || "desc";
  if (!resBox) return;

  const list = Array.isArray(APP_STATE.lastEventSearchMatches) ? [...APP_STATE.lastEventSearchMatches] : [];
  if (list.length === 0) {
    resBox.innerHTML = `<div class="text-xs text-slate-500 py-2">查無符合條件的通報事件。</div>`;
    return;
  }

  list.sort((a, b) => {
    const dCmp = String(a.date || "").localeCompare(String(b.date || ""));
    if (dCmp !== 0) return sortOrder === "asc" ? dCmp : -dCmp;
    const sA = a.shift === "日班" ? 0 : 1;
    const sB = b.shift === "日班" ? 0 : 1;
    return sortOrder === "asc" ? sA - sB : sB - sA;
  });

  if (statusEl) {
    statusEl.innerText = `共找到 ${list.length} 筆相關案件（${sortOrder === "asc" ? "舊 → 新" : "新 → 舊"}）`;
  }

  resBox.innerHTML = list.map(m => {
    const badgeCls = m.statusLabel === "未結案"
      ? "bg-rose-100 text-rose-800 border-rose-200"
      : "bg-emerald-100 text-emerald-800 border-emerald-200";
    const noteHtml = m.note
      ? `<div class="text-[11px] text-amber-800 mt-1"><i class="fa-solid fa-comment-dots mr-1"></i>備註：${escapeHtml(m.note)}</div>`
      : "";
    return `
      <div class="border border-slate-200 rounded-lg p-2.5 bg-slate-50/70 text-xs space-y-0.5">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="font-mono font-bold text-indigo-800">${escapeHtml(formatROCDate(m.date))}（${escapeHtml(m.date)}）</span>
          <span class="px-2 py-0.5 rounded bg-slate-200 text-slate-800 font-bold">${escapeHtml(m.shift)}</span>
          <span class="px-2 py-0.5 rounded border font-bold ${badgeCls}">${escapeHtml(m.statusLabel)}</span>
        </div>
        <div class="text-slate-800 leading-relaxed pt-0.5">${escapeHtml(m.text)}</div>
        ${noteHtml}
      </div>
    `;
  }).join("");
}

async function searchIncidentEventsHistory() {
  const kwInput = document.getElementById("evt-history-keyword");
  const statusEl = document.getElementById("evt-search-status");
  const resBox = document.getElementById("evt-history-search-results");
  const startDate = (document.getElementById("evt-search-start-date")?.value || "").trim();
  const endDate = (document.getElementById("evt-search-end-date")?.value || "").trim();
  if (!kwInput || !resBox) return;

  const kw = kwInput.value.trim().toLowerCase();
  if (!kw && !startDate && !endDate) {
    alert("請輸入關鍵字，或選擇日期區間後再搜尋！");
    kwInput.focus();
    return;
  }

  if (statusEl) statusEl.innerText = "正在搜尋歷史日誌與目前班別...";
  resBox.classList.remove("hidden");
  resBox.innerHTML = `<div class="text-xs text-slate-500 py-2">搜尋中，請稍候...</div>`;

  try {
    const matches = [];
    const seenKeys = new Set();

    const collectFromLogData = (docId, logObj) => {
      if (!logObj || !logObj.events) return;
      const dStr = logObj.date || docId.split("_")[0] || "";
      if (startDate && dStr && dStr < startDate) return;
      if (endDate && dStr && dStr > endDate) return;

      const sStr = logObj.shift || (docId.endsWith("_N") ? "夜班" : "日班");
      const groups = [
        { key: "open", label: "未結案", list: logObj.events.open || [] },
        { key: "closed", label: "已結案", list: logObj.events.closed || [] }
      ];
      groups.forEach(g => {
        g.list.forEach((evt, idx) => {
          const txt = String(evt?.text || "");
          const note = String(evt?.note || "");
          const kwMatch = !kw || txt.toLowerCase().includes(kw) || note.toLowerCase().includes(kw);
          if (kwMatch) {
            const uniq = `${docId}__${g.key}__${idx}__${txt}`;
            if (seenKeys.has(uniq)) return;
            seenKeys.add(uniq);
            matches.push({
              docId,
              date: dStr,
              shift: sStr,
              statusLabel: g.label,
              text: txt,
              note
            });
          }
        });
      });
    };

    if (APP_STATE.currentLogData) {
      const curId = getShiftDocId(APP_STATE.currentLogData.date, APP_STATE.currentLogData.shift);
      collectFromLogData(curId, APP_STATE.currentLogData);
    }

    const snap = await db.collection("duty_logs").orderBy("date", "desc").limit(180).get();
    snap.forEach(doc => {
      collectFromLogData(doc.id, doc.data());
    });

    APP_STATE.lastEventSearchMatches = matches;
    if (matches.length === 0) {
      if (statusEl) statusEl.innerText = "查無符合條件的通報事件";
      resBox.innerHTML = `<div class="text-xs text-slate-500 py-2">找不到符合搜尋條件的相關案件。</div>`;
      return;
    }

    renderIncidentEventSearchMatches();
  } catch (err) {
    if (statusEl) statusEl.innerText = "搜尋發生錯誤";
    resBox.innerHTML = `<div class="text-xs text-rose-600 py-2">搜尋失敗：${escapeHtml(err.message)}</div>`;
  }
}

function clearIncidentEventSearch() {
  const kwInput = document.getElementById("evt-history-keyword");
  const statusEl = document.getElementById("evt-search-status");
  const resBox = document.getElementById("evt-history-search-results");
  APP_STATE.lastEventSearchMatches = [];
  if (kwInput) kwInput.value = "";
  clearEventSearchDateRange();
  if (statusEl) statusEl.innerText = "輸入關鍵字可搜尋歷史日誌與目前班別案件";
  if (resBox) {
    resBox.innerHTML = "";
    resBox.classList.add("hidden");
  }
}

function deleteEvent(category, idx) {
  if (!confirm("確定刪除此筆通報紀錄？")) return;
  APP_STATE.currentLogData.events[category].splice(idx, 1);
  renderIncidentEvents(true);
  updateWordPageEstimate();
}

async function copyOpenEventsToClipboard() {
  const openArr = APP_STATE.currentLogData?.events?.open || [];
  if (openArr.length === 0) {
    alert("目前本班沒有「未結案」臨時通報事件可複製！");
    return;
  }

  const d = APP_STATE.currentLogData;
  const header = `【桃園機場工程處值班日誌｜${formatROCDate(d.date)} ${d.shift} 未結案通報事件確認】`;
  const lines = openArr.map((evt, idx) => {
    const cleanTxt = String(evt.text || "").trim();
    return `${idx + 1}. ${cleanTxt}`;
  });
  const formattedText = `${header}\n${lines.join("\n")}`;

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(formattedText);
    } else {
      const ta = document.createElement("textarea");
      ta.value = formattedText;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }

    const btn = document.getElementById("btn-copy-open-events");
    const icon = document.getElementById("btn-copy-open-events-icon");
    const txt = document.getElementById("btn-copy-open-events-text");
    if (btn && icon && txt) {
      btn.classList.remove("bg-rose-600", "hover:bg-rose-700");
      btn.classList.add("bg-emerald-600", "hover:bg-emerald-700");
      icon.className = "fa-solid fa-check";
      txt.innerText = `已複製 ${openArr.length} 筆未結案！`;
      setTimeout(() => {
        btn.classList.remove("bg-emerald-600", "hover:bg-emerald-700");
        btn.classList.add("bg-rose-600", "hover:bg-rose-700");
        icon.className = "fa-regular fa-copy";
        txt.innerText = "一鍵複製未結案";
      }, 2200);
    }
  } catch (err) {
    alert("複製失敗，請手動選取文字複製：" + err.message);
  }
}

async function handleEventPhotosUpload(event) {
  const files = Array.from(event.target.files || []);
  if (files.length === 0) return;

  showLoader(`正在處理並壓縮 ${files.length} 張現場照片（含 HEIC 轉檔）...`);
  try {
    if (!Array.isArray(APP_STATE.currentLogData.eventPhotos)) {
      APP_STATE.currentLogData.eventPhotos = [];
    }
    for (const file of files) {
      const compressed = await compressImageToDataUrl(file, 800, 0.78);
      APP_STATE.currentLogData.eventPhotos.push({
        id: "img_" + Date.now() + Math.random().toString(36).slice(2, 5),
        dataUrl: compressed.dataUrl,
        width: compressed.width,
        height: compressed.height,
        caption: ""
      });
    }
    renderEventPhotos(true);
    updateWordPageEstimate();
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("照片處理失敗：" + err.message);
  }
  event.target.value = "";
}

function renderEventPhotos(enableEdit) {
  const grid = document.getElementById("event-photos-grid");
  grid.innerHTML = "";
  const photos = APP_STATE.currentLogData.eventPhotos || [];

  if (photos.length === 0) {
    grid.innerHTML = `<p class="text-xs text-slate-400 col-span-3">尚未上傳現場照片</p>`;
    return;
  }

  photos.forEach((p, idx) => {
    const card = document.createElement("div");
    card.className = "border border-slate-300 rounded-lg p-2 bg-slate-50 flex flex-col gap-1.5 relative";
    card.innerHTML = `
      <img src="${p.dataUrl}" class="w-full h-40 object-cover rounded border border-slate-200" />
      <input type="text" value="${escapeHtml(p.caption || "")}" ${!enableEdit ? "disabled" : ""}
        placeholder="照片說明（選填）"
        oninput="APP_STATE.currentLogData.eventPhotos[${idx}].caption = this.value"
        class="w-full px-2 py-1 text-xs border rounded bg-white" />
      ${enableEdit ? `
        <button type="button" onclick="removeEventPhoto(${idx})"
          class="absolute top-3 right-3 bg-rose-600/90 hover:bg-rose-700 text-white w-6 h-6 rounded-full text-xs shadow">
          <i class="fa-solid fa-xmark"></i>
        </button>
      ` : ""}
    `;
    grid.appendChild(card);
  });
}

function removeEventPhoto(idx) {
  APP_STATE.currentLogData.eventPhotos.splice(idx, 1);
  renderEventPhotos(true);
  updateWordPageEstimate();
}

// ============================================================================
// === [模組 8] 儲存值班日誌（可選是否更新值班人＋是否封存鎖定）與監造同步 ===
// ============================================================================
async function saveDutyLog() {
  if (!APP_STATE.isEditMode) return;
  const data = APP_STATE.currentLogData;
  const docId = getShiftDocId(data.date, data.shift);

  const shouldUpdateStaff = !!document.getElementById("chk-update-staff-name")?.checked;
  let shouldLockLog = !!document.getElementById("chk-lock-shift-log")?.checked;
  const nowDate = new Date();
  const isAutoLocked = isShiftAutoLockedByPolicy(data, nowDate);

  if (data.isLocked && !shouldLockLog && !canUserUnlockThisLog(data, nowDate)) {
    alert("已超過交班時間 30 分鐘，一般人員不可解除「封存鎖定本班」，將維持封存狀態儲存。");
    shouldLockLog = true;
  }
  if (isAutoLocked && !shouldLockLog && APP_STATE.userProfile?.role !== "admin") {
    shouldLockLog = true;
  }

  showLoader("正在儲存值班日誌並同步監造回報...");
  try {
    data.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
    data.updatedBy = APP_STATE.userProfile.name;
    data.isLocked = shouldLockLog;

    if (shouldUpdateStaff) {
      data.dutyStaffName = APP_STATE.userProfile.name;
      await db.collection("duty_rosters").doc(docId).set({
        date: data.date,
        shift: data.shift,
        staffName: APP_STATE.userProfile.name,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
    }

    if (Array.isArray(data.keys)) {
      data.keys = sortKeysByCircleOrder(data.keys);
    }
    await db.collection("duty_logs").doc(docId).set(data);

    await db.collection("supervisor_reports").doc(docId).set({
      date: data.date,
      shift: data.shift,
      civil: data.supervisorReport.civil || "",
      power: data.supervisorReport.power || "",
      lastEditedBy: data.supervisorReport.lastEditedBy || `值班人員：${APP_STATE.userProfile.name}`,
      lastEditedAt: data.supervisorReport.lastEditedAt || new Date().toLocaleString("zh-TW")
    }, { merge: true });

    await writeAuditLog(
      "LOG",
      shouldLockLog ? "儲存並封存值班日誌" : "儲存值班日誌",
      docId,
      `更新值班人：${shouldUpdateStaff ? `是(${APP_STATE.userProfile.name})` : `否(維持「${data.dutyStaffName || "未指定"}」)`}；封存鎖定：${shouldLockLog ? "是" : "否"}`
    );

    renderLogEditorUI(true);
    hideLoader();
    alert("值班日誌已成功儲存！");
  } catch (err) {
    hideLoader();
    alert("儲存失敗：" + err.message);
  }
}

async function loadSupervisorForm() {
  const dateVal = document.getElementById("sup-date").value || getTodayStr();
  const shiftVal = document.getElementById("sup-shift").value || "日班";
  const docId = getShiftDocId(dateVal, shiftVal);

  showLoader("載入監造回報資料...");
  try {
    const snap = await db.collection("supervisor_reports").doc(docId).get();
    if (snap.exists) {
      const d = snap.data();
      document.getElementById("sup-civil-text").value = d.civil || "";
      document.getElementById("sup-power-text").value = d.power || "";
      document.getElementById("sup-last-edited").innerText =
        `最後編修人員：${d.lastEditedBy || "未知"} ｜ 時間：${d.lastEditedAt || ""}`;
    } else {
      document.getElementById("sup-civil-text").value = "";
      document.getElementById("sup-power-text").value = "";
      document.getElementById("sup-last-edited").innerText = "最後編修狀態：本班尚未有監造回報紀錄";
    }
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("讀取失敗：" + err.message);
  }
}

function autoFormatSupervisorField(field) {
  if (field === "civil") {
    const el = document.getElementById("sup-civil-text");
    el.value = smartFormatCivilReport(el.value);
  } else {
    const el = document.getElementById("sup-power-text");
    el.value = cleanPowerReportText(el.value);
  }
}

async function saveSupervisorReport() {
  const dateVal = document.getElementById("sup-date").value;
  const shiftVal = document.getElementById("sup-shift").value;
  const civilText = document.getElementById("sup-civil-text").value.trim();
  const powerText = document.getElementById("sup-power-text").value.trim();
  const docId = getShiftDocId(dateVal, shiftVal);

  const editorLabel = `監造單位(${APP_STATE.userProfile.dept})：${APP_STATE.userProfile.name}`;
  const timeLabel = new Date().toLocaleString("zh-TW");

  showLoader("正在儲存監造回報並同步至值班日誌...");
  try {
    const payload = {
      date: dateVal,
      shift: shiftVal,
      civil: civilText,
      power: powerText,
      lastEditedBy: editorLabel,
      lastEditedAt: timeLabel
    };

    await db.collection("supervisor_reports").doc(docId).set(payload, { merge: true });

    const logRef = db.collection("duty_logs").doc(docId);
    const logSnap = await logRef.get();
    if (logSnap.exists) {
      await logRef.update({
        "supervisorReport.civil": civilText,
        "supervisorReport.power": powerText,
        "supervisorReport.lastEditedBy": editorLabel,
        "supervisorReport.lastEditedAt": timeLabel
      });
    }

    await writeAuditLog(
      "SUPERVISOR",
      "送出監造例行回報",
      docId,
      `土木3號字數：${civilText.length}；動力10號字數：${powerText.length}`
    );

    document.getElementById("sup-last-edited").innerText = `最後編修人員：${editorLabel} ｜ 時間：${timeLabel}`;
    hideLoader();
    alert("監造回報已成功送出並同步！");
  } catch (err) {
    hideLoader();
    alert("送出失敗：" + err.message);
  }
}

// ============================================================================
// === [模組 9] 原版樣式 Word (.docx) 匯出 ===
// ============================================================================
function parseInlineHtmlToRuns(html, baseFontSize = 20, prefixRuns = [], forceBold = false) {
  const { TextRun } = window.docx;
  const container = document.createElement("div");
  container.innerHTML = html || "";

  const runs = [...prefixRuns];

  function walk(node, styleState = {}) {
    node.childNodes.forEach(child => {
      if (child.nodeType === Node.TEXT_NODE) {
        const txt = child.textContent;
        if (txt) {
          runs.push(new TextRun({
            text: txt,
            font: "Microsoft JhengHei",
            size: baseFontSize,
            bold: forceBold || !!styleState.bold,
            underline: styleState.underline ? {} : undefined,
            color: styleState.color || "000000",
            highlight: styleState.yellow ? "yellow" : undefined
          }));
        }
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = child.tagName.toUpperCase();
        const nextStyle = { ...styleState };
        if (tag === "B" || tag === "STRONG") nextStyle.bold = true;
        if (tag === "U") nextStyle.underline = true;

        const bg = (child.style?.backgroundColor || "").toLowerCase();
        if (bg.includes("254, 240, 138") || bg.includes("yellow") || bg.includes("#fef08a") || bg.includes("255, 255, 0")) {
          nextStyle.yellow = true;
        }
        const fg = (child.style?.color || child.getAttribute("color") || "").toLowerCase();
        if (fg.includes("220, 38, 38") || fg.includes("#dc2626") || fg.includes("red")) nextStyle.color = "DC2626";
        if (fg.includes("2, 132, 199") || fg.includes("#0284c7") || fg.includes("blue")) nextStyle.color = "0284C7";

        if (tag === "BR") {
          runs.push(new TextRun({ break: 1 }));
        } else {
          walk(child, nextStyle);
        }
      }
    });
  }

  walk(container);
  return runs;
}

function parseRichHtmlToDocxParagraphs(html, baseFontSize = 20) {
  const { Paragraph, TextRun } = window.docx;
  const container = document.createElement("div");
  container.innerHTML = html || "";

  const paragraphs = [];
  const blocks = container.querySelectorAll("div, p, li");

  if (blocks.length === 0) {
    const runs = parseInlineHtmlToRuns(container.innerHTML, baseFontSize);
    if (runs.length > 0) {
      paragraphs.push(new Paragraph({ spacing: { before: 12, after: 12, line: 220 }, children: runs }));
    }
  } else {
    blocks.forEach(blk => {
      if (blk.querySelector("div, p, li")) return;
      const prefixRuns = [];
      if (blk.tagName.toUpperCase() === "LI") {
        const isOrdered = blk.parentElement?.tagName.toUpperCase() === "OL";
        const idx = Array.from(blk.parentElement.children).indexOf(blk) + 1;
        prefixRuns.push(new TextRun({
          text: isOrdered ? `${idx}. ` : "• ",
          font: "Microsoft JhengHei",
          size: baseFontSize
        }));
      }
      const runs = parseInlineHtmlToRuns(blk.innerHTML, baseFontSize, prefixRuns);
      if (runs.length > 0) {
        paragraphs.push(new Paragraph({ spacing: { before: 12, after: 12, line: 220 }, children: runs }));
      }
    });
  }

  return paragraphs.length > 0
    ? paragraphs
    : [new Paragraph({ children: [new TextRun({ text: "", font: "Microsoft JhengHei", size: baseFontSize })] })];
}

function dataUrlToUint8Array(dataUrl) {
  const base64 = dataUrl.split(",")[1];
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function buildDocxDocument(logData) {
  const {
    Document, Paragraph, TextRun, Table, TableRow, TableCell,
    WidthType, AlignmentType, BorderStyle, PageBreak, ImageRun,
    VerticalAlign, Footer
  } = window.docx;

  const SZ_BODY  = 20;
  const SZ_CHK   = 22;
  const SZ_HEAD  = 23;
  const SZ_BOX   = 26;
  const SZ_TITLE = 28;

  const thickBorder = { style: BorderStyle.SINGLE, size: 18, color: "000000" };
  const thinBorder = { style: BorderStyle.SINGLE, size: 6, color: "000000" };
  const noneBorder = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };

  const outerCellMargins = { top: 65, bottom: 65, left: 110, right: 110 };

  const makePara = (text, options = {}) => new Paragraph({
    spacing: { before: 12, after: 12, line: 220 },
    ...options,
    children: [new TextRun({
      text: String(text || ""),
      font: "Microsoft JhengHei",
      size: SZ_BODY,
      ...(options.run || {})
    })]
  });

  const checklistParas = (logData.checklist || []).map(item => {
    const boxRun = new TextRun({
      text: item.checked ? "■" : "□",
      font: "Microsoft JhengHei",
      size: SZ_BOX,
      bold: true
    });
    const spaceRun = new TextRun({
      text: " ",
      font: "Microsoft JhengHei",
      size: SZ_CHK,
      bold: true
    });
    const itemHtml = item.labelHtml || escapeHtml(item.label || "");
    const children = parseInlineHtmlToRuns(itemHtml, SZ_CHK, [spaceRun, boxRun, spaceRun], true);
    if (item.note) {
      children.push(new TextRun({
        text: `  ${item.note}`,
        font: "Microsoft JhengHei",
        size: SZ_CHK,
        bold: true,
        highlight: "yellow"
      }));
    }
    return new Paragraph({ spacing: { before: 6, after: 6, line: 205 }, children });
  });

  const keyRows = [];
  const keys = logData.keys || [];
  for (let i = 0; i < keys.length; i += 4) {
    const cells = [];
    for (let j = 0; j < 4; j++) {
      const k = keys[i + j];
      cells.push(new TableCell({
        width: { size: 19, type: WidthType.PERCENTAGE },
        verticalAlign: VerticalAlign.CENTER,
        margins: { top: 30, bottom: 30, left: 65, right: 45 },
        borders: { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder },
        children: [makePara(k ? k.name : "", { spacing: { before: 8, after: 8, line: 205 } })]
      }));
      cells.push(new TableCell({
        width: { size: 6, type: WidthType.PERCENTAGE },
        verticalAlign: VerticalAlign.CENTER,
        margins: { top: 30, bottom: 30, left: 20, right: 20 },
        borders: { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder },
        children: [makePara(k ? (k.status === "OK" ? "✓" : "✗") : "", {
          alignment: AlignmentType.CENTER,
          spacing: { before: 8, after: 8, line: 205 },
          run: { bold: true, color: k && k.status !== "OK" ? "DC2626" : "000000" }
        })]
      }));
    }
    keyRows.push(new TableRow({ children: cells }));
  }

  keyRows.push(
    new TableRow({
      children: [
        new TableCell({
          columnSpan: 8,
          margins: { top: 40, bottom: 40, left: 75, right: 75 },
          borders: { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder },
          children: [
            makePara("✓：數量正確。✗：數量有缺，請於備註說明(為鑰匙編號)；", { spacing: { before: 8, after: 8, line: 210 } }),
            new Paragraph({
              spacing: { before: 8, after: 8, line: 210 },
              children: [
                new TextRun({ text: "備註：", font: "Microsoft JhengHei", size: SZ_BODY, bold: true }),
                new TextRun({
                  text: logData.keyRemark || "無",
                  font: "Microsoft JhengHei",
                  size: SZ_BODY,
                  highlight: logData.keyRemark ? "yellow" : undefined
                })
              ]
            })
          ]
        })
      ]
    })
  );

  const handoverParas = parseRichHtmlToDocxParagraphs(logData.handoverHtml, SZ_BODY);

  const defaultSlots = logData.shift === "日班"
    ? ["0830~1230", "1230~1630", "1630~2030"]
    : ["2030~0030", "0030~0430", "0430~0830"];

  const patrolSub = logData.patrolSubtitle || CONFIG.DEFAULT_PATROL_SUBTITLE;
  const patrolRows = [
    new TableRow({
      children: [
        new TableCell({
          width: { size: 22, type: WidthType.PERCENTAGE },
          margins: { top: 40, bottom: 40, left: 60, right: 60 },
          borders: { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder },
          children: [makePara("巡檢時間", { alignment: AlignmentType.CENTER, run: { bold: true } })]
        }),
        new TableCell({
          width: { size: 58, type: WidthType.PERCENTAGE },
          margins: { top: 40, bottom: 40, left: 80, right: 80 },
          borders: { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder },
          children: [makePara("巡檢區域", { alignment: AlignmentType.CENTER, run: { bold: true } })]
        }),
        new TableCell({
          width: { size: 20, type: WidthType.PERCENTAGE },
          margins: { top: 40, bottom: 40, left: 50, right: 50 },
          borders: { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder },
          children: [makePara("巡檢結果", { alignment: AlignmentType.CENTER, run: { bold: true } })]
        })
      ]
    }),
    ...logData.patrol.map((p, idx) => {
      const slotLabel = p.timeSlot || defaultSlots[idx] || "";
      const timePara = makePara(slotLabel, {
        alignment: AlignmentType.CENTER,
        spacing: { before: 15, after: 15, line: 220 },
        run: { bold: true }
      });

      const taxiwayVal = (p.taxiway || "").trim();
      const otherVal = (p.other || "").trim();
      const hasTaxiway = taxiwayVal.length > 0 && taxiwayVal !== "無";
      const hasOther = otherVal.length > 0 && otherVal !== "無";

      const rwyPara = new Paragraph({
        spacing: { before: 12, after: 12, line: 215 },
        children: [
          new TextRun({ text: p.rwy05L ? "■" : "□", font: "Microsoft JhengHei", size: SZ_BOX }),
          new TextRun({ text: "跑道：05L/23R      ", font: "Microsoft JhengHei", size: SZ_BODY }),
          new TextRun({ text: p.rwy05R ? "■" : "□", font: "Microsoft JhengHei", size: SZ_BOX }),
          new TextRun({ text: "跑道：05R/23L", font: "Microsoft JhengHei", size: SZ_BODY })
        ]
      });

      const taxiwayPara = new Paragraph({
        spacing: { before: 12, after: 12, line: 215 },
        children: [
          new TextRun({ text: hasTaxiway ? "■" : "□", font: "Microsoft JhengHei", size: SZ_BOX }),
          new TextRun({ text: `滑行道：${taxiwayVal}`, font: "Microsoft JhengHei", size: SZ_BODY })
        ]
      });

      const otherPara = new Paragraph({
        spacing: { before: 12, after: 12, line: 215 },
        children: [
          new TextRun({ text: hasOther ? "■" : "□", font: "Microsoft JhengHei", size: SZ_BOX }),
          new TextRun({ text: `其他：${otherVal}`, font: "Microsoft JhengHei", size: SZ_BODY })
        ]
      });

      const resultPara = new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 12, after: 12, line: 215 },
        children: [
          new TextRun({ text: p.result === "正常" ? "■" : "□", font: "Microsoft JhengHei", size: SZ_BOX }),
          new TextRun({ text: "正常   ", font: "Microsoft JhengHei", size: SZ_BODY }),
          new TextRun({ text: p.result === "異常" ? "■" : "□", font: "Microsoft JhengHei", size: SZ_BOX }),
          new TextRun({ text: "異常", font: "Microsoft JhengHei", size: SZ_BODY })
        ]
      });

      return new TableRow({
        children: [
          new TableCell({
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 35, bottom: 35, left: 60, right: 60 },
            borders: { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder },
            children: [timePara]
          }),
          new TableCell({
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 35, bottom: 35, left: 80, right: 80 },
            borders: { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder },
            children: [rwyPara, taxiwayPara, otherPara]
          }),
          new TableCell({
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 35, bottom: 35, left: 50, right: 50 },
            borders: { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder },
            children: [resultPara]
          })
        ]
      });
    }),
    new TableRow({
      children: [
        new TableCell({
          verticalAlign: VerticalAlign.CENTER,
          margins: { top: 35, bottom: 35, left: 60, right: 60 },
          borders: { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder },
          children: [makePara("異常說明", { alignment: AlignmentType.CENTER, run: { bold: true } })]
        }),
        new TableCell({
          columnSpan: 2,
          verticalAlign: VerticalAlign.CENTER,
          margins: { top: 35, bottom: 35, left: 80, right: 80 },
          borders: { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder },
          children: [makePara(logData.patrolAbnormalNote || "無")]
        })
      ]
    })
  ];

  const page1OuterTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: thickBorder, bottom: thickBorder, left: thickBorder, right: thickBorder },
    rows: [
      new TableRow({
        children: [
          new TableCell({
            margins: { top: 65, bottom: 25, left: 110, right: 110 },
            borders: { top: thickBorder, bottom: noneBorder, left: thickBorder, right: thickBorder },
            children: [
              makePara("接班例行檢核：", { run: { bold: true, size: SZ_HEAD }, spacing: { before: 8, after: 14 } }),
              ...checklistParas,
              new Paragraph({ spacing: { before: 15, after: 0 }, children: [] }),
              new Table({
                width: { size: 100, type: WidthType.PERCENTAGE },
                borders: {
                  top: thinBorder,
                  bottom: thinBorder,
                  left: thinBorder,
                  right: thinBorder,
                  insideHorizontal: thinBorder,
                  insideVertical: thinBorder
                },
                rows: keyRows
              }),
              new Paragraph({
                spacing: { before: 0, after: 0, line: 60 },
                children: [new TextRun({ text: "", size: 2 })]
              })
            ]
          })
        ]
      }),
      new TableRow({
        children: [
          new TableCell({
            margins: { top: 20, bottom: 65, left: 110, right: 110 },
            borders: { top: noneBorder, bottom: thinBorder, left: thickBorder, right: thickBorder },
            children: handoverParas
          })
        ]
      }),
      new TableRow({
        children: [
          new TableCell({
            margins: outerCellMargins,
            borders: { top: thinBorder, bottom: thickBorder, left: thickBorder, right: thickBorder },
            children: [
              new Paragraph({
                spacing: { before: 15, after: 25 },
                children: [
                  new TextRun({ text: "當班巡檢紀錄", font: "Microsoft JhengHei", size: SZ_HEAD, bold: true }),
                  new TextRun({ text: `${patrolSub}：`, font: "Microsoft JhengHei", size: SZ_BODY })
                ]
              }),
              new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: patrolRows })
            ]
          })
        ]
      })
    ]
  });

  const civilLines = (logData.supervisorReport?.civil || "無").split(/\r?\n/).filter(l => l.trim().length > 0);
  const powerLines = (logData.supervisorReport?.power || "無").split(/\r?\n/).filter(l => l.trim().length > 0);

  const supervisorFullWidthChildren = [
    makePara("空側監造單位例行回報：(每日0730L及1930L，土木3號及動力10號回報)", { run: { bold: true, size: SZ_HEAD }, spacing: { before: 8, after: 20 } }),
    new Paragraph({
      spacing: { before: 10, after: 10, line: 215 },
      children: [new TextRun({ text: "土木3號：", font: "Microsoft JhengHei", size: SZ_BODY, bold: true, underline: {} })]
    }),
    ...(civilLines.length ? civilLines : ["無"]).map(l => makePara(l, { spacing: { before: 8, after: 8, line: 210 } })),
    new Paragraph({
      spacing: { before: 28, after: 10, line: 215 },
      children: [new TextRun({ text: "動力10號：", font: "Microsoft JhengHei", size: SZ_BODY, bold: true, underline: {} })]
    }),
    ...(powerLines.length ? powerLines : ["無"]).map(l => makePara(l, { spacing: { before: 8, after: 8, line: 210 } }))
  ];

  const closedParas = (logData.events.closed.length ? logData.events.closed : [{ text: "無" }])
    .map((e, i) => makePara(logData.events.closed.length ? `${i + 1}. ${e.text}` : "無", { spacing: { before: 8, after: 8, line: 210 } }));
  const openParas = (logData.events.open.length ? logData.events.open : [{ text: "無" }])
    .map((e, i) => makePara(logData.events.open.length ? `${i + 1}. ${e.text}` : "無", { spacing: { before: 8, after: 8, line: 210 } }));

  const eventCellChildren = [
    makePara("臨時通報事件：(含系統告警、各單位通報、臨時發佈NOTAM、配合飛測等)", { run: { bold: true, size: SZ_HEAD }, spacing: { before: 8, after: 18 } }),
    makePara("已結案：", { run: { bold: true }, spacing: { before: 8, after: 8 } }),
    ...closedParas,
    makePara("未結案：", { run: { bold: true }, spacing: { before: 18, after: 8 } }),
    ...openParas
  ];

  const page2OuterTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: thickBorder, bottom: thickBorder, left: thickBorder, right: thickBorder },
    rows: [
      new TableRow({
        children: [
          new TableCell({
            margins: outerCellMargins,
            borders: { top: thickBorder, bottom: thinBorder, left: thickBorder, right: thickBorder },
            children: supervisorFullWidthChildren
          })
        ]
      }),
      new TableRow({
        children: [
          new TableCell({
            margins: outerCellMargins,
            borders: { top: thinBorder, bottom: thinBorder, left: thickBorder, right: thickBorder },
            children: eventCellChildren
          })
        ]
      }),
      new TableRow({
        children: [
          new TableCell({
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
            borders: { top: thinBorder, bottom: thickBorder, left: thickBorder, right: thickBorder },
            children: [
              new Table({
                width: { size: 100, type: WidthType.PERCENTAGE },
                rows: [
                  new TableRow({
                    children: [
                      new TableCell({
                        width: { size: 50, type: WidthType.PERCENTAGE },
                        verticalAlign: VerticalAlign.CENTER,
                        margins: { top: 60, bottom: 60, left: 80, right: 80 },
                        borders: { top: noneBorder, bottom: thinBorder, left: noneBorder, right: thinBorder },
                        children: [
                          makePara("值班人員", { alignment: AlignmentType.CENTER, run: { bold: true, size: SZ_HEAD }, spacing: { before: 0, after: 0 } })
                        ]
                      }),
                      new TableCell({
                        width: { size: 50, type: WidthType.PERCENTAGE },
                        verticalAlign: VerticalAlign.CENTER,
                        margins: { top: 60, bottom: 60, left: 80, right: 80 },
                        borders: { top: noneBorder, bottom: thinBorder, left: thinBorder, right: noneBorder },
                        children: [
                          makePara("接班人員", { alignment: AlignmentType.CENTER, run: { bold: true, size: SZ_HEAD }, spacing: { before: 0, after: 0 } })
                        ]
                      })
                    ]
                  }),
                  new TableRow({
                    children: [
                      new TableCell({
                        width: { size: 50, type: WidthType.PERCENTAGE },
                        margins: { top: 240, bottom: 240, left: 80, right: 80 },
                        borders: { top: thinBorder, bottom: noneBorder, left: noneBorder, right: thinBorder },
                        children: [makePara("", { spacing: { before: 0, after: 0 } })]
                      }),
                      new TableCell({
                        width: { size: 50, type: WidthType.PERCENTAGE },
                        margins: { top: 240, bottom: 240, left: 80, right: 80 },
                        borders: { top: thinBorder, bottom: noneBorder, left: thinBorder, right: noneBorder },
                        children: [makePara("", { spacing: { before: 0, after: 0 } })]
                      })
                    ]
                  })
                ]
              })
            ]
          })
        ]
      })
    ]
  });

  const docChildren = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 65 },
      children: [
        new TextRun({
          text: `桃園國際機場公司工程處值班日誌 (${formatROCDate(logData.date)}${logData.shift})`,
          font: "Microsoft JhengHei",
          size: SZ_TITLE,
          bold: true
        })
      ]
    }),
    page1OuterTable,
    new Paragraph({ spacing: { before: 0, after: 0 }, children: [new PageBreak()] }),
    page2OuterTable
  ];

  const photos = APP_STATE.enableEventPhotos ? (logData.eventPhotos || []) : [];
  if (photos.length > 0) {
    const photoGridRows = [];
    const targetPhotoW = 265;

    for (let i = 0; i < photos.length; i += 2) {
      const pairCells = [];
      for (let j = 0; j < 2; j++) {
        const item = photos[i + j];
        if (item) {
          const imgBytes = dataUrlToUint8Array(item.dataUrl);
          const targetH = Math.round((item.height / item.width) * targetPhotoW);
          const cellChildren = [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 20, after: 10 },
              children: [
                new ImageRun({
                  data: imgBytes,
                  transformation: { width: targetPhotoW, height: targetH }
                })
              ]
            })
          ];
          if (item.caption) {
            cellChildren.push(makePara(item.caption, {
              alignment: AlignmentType.CENTER,
              spacing: { before: 5, after: 20 },
              run: { size: 19, bold: true }
            }));
          }
          pairCells.push(new TableCell({
            width: { size: 50, type: WidthType.PERCENTAGE },
            margins: { top: 15, bottom: 15, left: 12, right: 12 },
            borders: { top: noneBorder, bottom: noneBorder, left: noneBorder, right: noneBorder },
            children: cellChildren
          }));
        } else {
          pairCells.push(new TableCell({
            width: { size: 50, type: WidthType.PERCENTAGE },
            margins: { top: 15, bottom: 15, left: 12, right: 12 },
            borders: { top: noneBorder, bottom: noneBorder, left: noneBorder, right: noneBorder },
            children: [makePara("", { spacing: { before: 0, after: 0 } })]
          }));
        }
      }
      photoGridRows.push(new TableRow({ children: pairCells }));
    }

    const photoOuterTable = new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: { top: thickBorder, bottom: thickBorder, left: thickBorder, right: thickBorder },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              margins: { top: 60, bottom: 60, left: 30, right: 30 },
              borders: { top: thickBorder, bottom: thickBorder, left: thickBorder, right: thickBorder },
              children: [
                makePara("現場處理照片紀錄：", { run: { bold: true, size: SZ_HEAD }, spacing: { before: 8, after: 25 } }),
                new Table({
                  width: { size: 100, type: WidthType.PERCENTAGE },
                  borders: {
                    top: noneBorder,
                    bottom: noneBorder,
                    left: noneBorder,
                    right: noneBorder,
                    insideHorizontal: noneBorder,
                    insideVertical: noneBorder
                  },
                  rows: photoGridRows
                })
              ]
            })
          ]
        })
      ]
    });

    docChildren.push(
      new Paragraph({ spacing: { before: 0, after: 0 }, children: [new PageBreak()] }),
      photoOuterTable
    );
  }

  return new Document({
    sections: [{
      properties: {
        page: {
          margin: { top: 460, right: 480, bottom: 440, left: 480, footer: 210 }
        }
      },
      footers: {
        default: new Footer({
          children: [
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              spacing: { before: 0, after: 0 },
              children: [
                new TextRun({
                  text: "(雙面列印)",
                  font: "Microsoft JhengHei",
                  size: 18
                })
              ]
            })
          ]
        })
      },
      children: docChildren
    }]
  });
}

async function exportSingleWord(mode) {
  if (!APP_STATE.currentLogData) return;
  const d = APP_STATE.currentLogData;
  const rocCompact = formatROCDate(d.date).replace(/\./g, "");
  const fileName = `${rocCompact}_工程處值班日誌(${d.shift}).docx`;

  showLoader(mode === "email" ? "正在產生Word 檔案並透過公司信箱寄出..." : "正在產生 Word 檔案...");
  try {
    const doc = buildDocxDocument(d);
    const blob = await window.docx.Packer.toBlob(doc);

    if (mode === "download") {
      saveAs(blob, fileName);
      await writeAuditLog("EXPORT_ADMIN", "匯出單筆 Word", getShiftDocId(d.date, d.shift), `下載檔案：${fileName}`);
      hideLoader();
    } else if (mode === "email") {
      const base64Data = await blobToBase64(blob);
      const res = await fetch(CONFIG.GAS_WEB_APP_URL, {
        method: "POST",
        body: JSON.stringify({
          action: "send_word_email",
          toEmail: APP_STATE.currentUser.email,
          fileName: fileName,
          fileBase64: base64Data,
          subject: `【工程處值班日誌】${formatROCDate(d.date)} ${d.shift}`
        })
      });
      const result = await res.json();
      if (result.success) {
        await writeAuditLog("EXPORT_ADMIN", "寄送 Word 至信箱", getShiftDocId(d.date, d.shift), `寄至：${APP_STATE.currentUser.email}`);
        hideLoader();
        alert(`已成功將「${fileName}」寄送至您的信箱：${APP_STATE.currentUser.email}`);
      } else {
        throw new Error(result.message || "寄信失敗");
      }
    }
  } catch (err) {
    hideLoader();
    alert("匯出作業失敗：" + err.message);
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// ============================================================================
// === [模組 10] 歷史月曆檢視、班表辨識與 ZIP 匯出 ===
// ============================================================================
function toggleHistoryLayoutMode() {
  APP_STATE.historyLayoutMode = APP_STATE.historyLayoutMode === "calendar" ? "list" : "calendar";
  document.getElementById("history-layout-label").innerText =
    APP_STATE.historyLayoutMode === "calendar" ? "切換列表檢視" : "切換月曆檢視";
  renderHistoryCalendarUI();
}

async function renderHistoryCalendar() {
  const isSup = APP_STATE.userProfile?.role === "supervisor";
  const titleEl = document.getElementById("history-view-title");
  const subEl = document.getElementById("history-view-subtitle");
  if (titleEl && subEl) {
    if (isSup) {
      titleEl.innerHTML = `<i class="fa-solid fa-calendar-days mr-2 text-sky-600"></i>工程處值班人員班表查詢（僅供檢視值班名單）`;
      subEl.innerText = "監造單位可檢視每日日班／夜班工程處值班人員名單（依權限控管，不開放瀏覽或匯出值班日誌內容）。";
    } else {
      titleEl.innerHTML = `<i class="fa-solid fa-calendar-days mr-2 text-sky-600"></i>歷史值班日誌查詢與批次匯出（保存 180 天 / 半年）`;
      subEl.innerText = "支援上傳 PDF 或圖片班表自動帶入每日值班人員；勾選跨月多筆班別可一鍵打包為 ZIP 下載。";
    }
  }
  document.querySelectorAll(".staff-only-history-ctrl").forEach(el => {
    el.classList.toggle("hidden", isSup);
  });

  const year = APP_STATE.calendarYear;
  const month = APP_STATE.calendarMonth;
  document.getElementById("calendar-month-label").innerText = `${year} 年 ${month + 1} 月`;

  const startStr = `${year}-${String(month + 1).padStart(2, "0")}-01`;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const endStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;

  showLoader(isSup ? "讀取工程處值班人員班表..." : "讀取歷史日誌與值班人員班表...");
  const existingIds = new Set();
  const rosterMap = {};

  try {
    const rosterSnap = await db.collection("duty_rosters")
      .where("date", ">=", startStr)
      .where("date", "<=", endStr)
      .get();
    rosterSnap.forEach(doc => {
      const r = doc.data();
      if (r.staffName) rosterMap[doc.id] = r.staffName;
    });

    if (!isSup) {
      const snap = await db.collection("duty_logs")
        .where("date", ">=", startStr)
        .where("date", "<=", endStr)
        .get();
      snap.forEach(doc => {
        existingIds.add(doc.id);
        const d = doc.data();
        if (d.dutyStaffName) {
          rosterMap[doc.id] = d.dutyStaffName;
        } else if (d.updatedBy && !rosterMap[doc.id]) {
          rosterMap[doc.id] = d.updatedBy;
        }
      });
    }
  } catch (e) {
    console.error("讀取月曆資料失敗:", e);
  }
  hideLoader();

  APP_STATE.currentMonthExistingIds = Array.from(existingIds);
  APP_STATE.currentMonthRosterMap = rosterMap;
  const batchEl = document.getElementById("batch-count");
  if (batchEl) batchEl.innerText = APP_STATE.selectedBatchIds.size;

  renderHistoryCalendarUI();
}

function renderHistoryCalendarUI() {
  const isSup = APP_STATE.userProfile?.role === "supervisor";
  const year = APP_STATE.calendarYear;
  const month = APP_STATE.calendarMonth;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDay = new Date(year, month, 1).getDay();
  const existingIds = new Set(APP_STATE.currentMonthExistingIds || []);
  const rosterMap = APP_STATE.currentMonthRosterMap || {};

  const grid = document.getElementById("calendar-grid");
  const listView = document.getElementById("history-list-view");
  const weekdayHeader = document.getElementById("calendar-weekday-header");

  if (APP_STATE.historyLayoutMode === "list") {
    grid.classList.add("hidden");
    weekdayHeader.classList.add("hidden");
    listView.classList.remove("hidden");
    listView.innerHTML = "";

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const wk = ["日", "一", "二", "三", "四", "五", "六"][new Date(year, month, day).getDay()];
      const dayId = `${dateStr}_D`;
      const nightId = `${dateStr}_N`;
      const hasDay = existingIds.has(dayId);
      const hasNight = existingIds.has(nightId);
      const dStaff = rosterMap[dayId] || "未排班";
      const nStaff = rosterMap[nightId] || "未排班";

      const row = document.createElement("div");
      row.className = "bg-white border border-slate-200 rounded-lg p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2";

      if (isSup) {
        row.innerHTML = `
          <div class="text-xs font-bold text-slate-800">${month + 1}/${day}（${wk}）</div>
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <span class="px-2.5 py-1 rounded font-medium ${rosterMap[dayId] ? "bg-sky-50 text-sky-900 border border-sky-200" : "bg-slate-100 text-slate-500"}">
              日班：${escapeHtml(dStaff)}
            </span>
            <span class="px-2.5 py-1 rounded font-medium ${rosterMap[nightId] ? "bg-indigo-50 text-indigo-900 border border-indigo-200" : "bg-slate-100 text-slate-500"}">
              夜班：${escapeHtml(nStaff)}
            </span>
          </div>
        `;
      } else {
        row.innerHTML = `
          <div class="text-xs font-bold text-slate-800">${month + 1}/${day}（${wk}）</div>
          <div class="flex flex-wrap items-center gap-2">
            <label class="inline-flex items-center gap-1.5 text-xs">
              <input type="checkbox" ${!hasDay ? "disabled" : ""} ${APP_STATE.selectedBatchIds.has(dayId) ? "checked" : ""}
                onchange="toggleBatchId('${dayId}', this.checked)" class="w-4 h-4" />
              <button type="button" onclick="openHistoryShift('${dateStr}', '日班')"
                class="px-2.5 py-1 rounded font-medium ${hasDay ? "bg-sky-100 text-sky-900 hover:bg-sky-200" : "bg-slate-100 text-slate-500"}">
                日班：${escapeHtml(dStaff)}
              </button>
            </label>
            <label class="inline-flex items-center gap-1.5 text-xs">
              <input type="checkbox" ${!hasNight ? "disabled" : ""} ${APP_STATE.selectedBatchIds.has(nightId) ? "checked" : ""}
                onchange="toggleBatchId('${nightId}', this.checked)" class="w-4 h-4" />
              <button type="button" onclick="openHistoryShift('${dateStr}', '夜班')"
                class="px-2.5 py-1 rounded font-medium ${hasNight ? "bg-indigo-100 text-indigo-900 hover:bg-indigo-200" : "bg-slate-100 text-slate-500"}">
                夜班：${escapeHtml(nStaff)}
              </button>
            </label>
          </div>
        `;
      }
      listView.appendChild(row);
    }
    return;
  }

  grid.classList.remove("hidden");
  weekdayHeader.classList.remove("hidden");
  listView.classList.add("hidden");
  grid.innerHTML = "";

  for (let i = 0; i < firstDay; i++) {
    grid.innerHTML += `<div class="calendar-cell bg-slate-50 rounded border border-slate-100"></div>`;
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const dayId = `${dateStr}_D`;
    const nightId = `${dateStr}_N`;
    const hasDay = existingIds.has(dayId);
    const hasNight = existingIds.has(nightId);
    const dayStaff = rosterMap[dayId] ? ` ${escapeHtml(rosterMap[dayId])}` : "";
    const nightStaff = rosterMap[nightId] ? ` ${escapeHtml(rosterMap[nightId])}` : "";

    const cell = document.createElement("div");
    cell.className = "calendar-cell bg-white rounded-lg border border-slate-200 p-1 sm:p-1.5 flex flex-col justify-between min-w-0";

    if (isSup) {
      cell.innerHTML = `
        <div class="text-[11px] sm:text-xs font-bold text-slate-700 px-0.5">${day}</div>
        <div class="space-y-1 mt-1">
          <div title="日班${dayStaff}"
            class="text-[10px] sm:text-[11px] py-0.5 px-1.5 rounded font-medium truncate text-left select-none ${rosterMap[dayId] ? "bg-sky-50 text-sky-900 border border-sky-200/80" : "bg-slate-100 text-slate-400"}">
            <span class="sm:hidden">日</span><span class="hidden sm:inline">日班</span>${dayStaff}
          </div>
          <div title="夜班${nightStaff}"
            class="text-[10px] sm:text-[11px] py-0.5 px-1.5 rounded font-medium truncate text-left select-none ${rosterMap[nightId] ? "bg-indigo-50 text-indigo-900 border border-indigo-200/80" : "bg-slate-100 text-slate-400"}">
            <span class="sm:hidden">夜</span><span class="hidden sm:inline">夜班</span>${nightStaff}
          </div>
        </div>
      `;
    } else {
      cell.innerHTML = `
        <div class="text-[11px] sm:text-xs font-bold text-slate-700 px-0.5">${day}</div>
        <div class="space-y-1 mt-1">
          <div class="flex items-center gap-0.5 sm:gap-1 min-w-0">
            <input type="checkbox" ${!hasDay ? "disabled" : ""} ${APP_STATE.selectedBatchIds.has(dayId) ? "checked" : ""}
              onchange="toggleBatchId('${dayId}', this.checked)" class="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
            <button type="button" onclick="openHistoryShift('${dateStr}', '日班')"
              title="日班${dayStaff}"
              class="flex-1 min-w-0 text-[10px] sm:text-[11px] py-0.5 px-1 rounded font-medium truncate text-left ${hasDay ? "bg-sky-100 text-sky-900 hover:bg-sky-200" : "bg-slate-100 text-slate-500"}">
              <span class="sm:hidden">日</span><span class="hidden sm:inline">日班</span>${dayStaff}
            </button>
          </div>
          <div class="flex items-center gap-0.5 sm:gap-1 min-w-0">
            <input type="checkbox" ${!hasNight ? "disabled" : ""} ${APP_STATE.selectedBatchIds.has(nightId) ? "checked" : ""}
              onchange="toggleBatchId('${nightId}', this.checked)" class="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
            <button type="button" onclick="openHistoryShift('${dateStr}', '夜班')"
              title="夜班${nightStaff}"
              class="flex-1 min-w-0 text-[10px] sm:text-[11px] py-0.5 px-1 rounded font-medium truncate text-left ${hasNight ? "bg-indigo-100 text-indigo-900 hover:bg-indigo-200" : "bg-slate-100 text-slate-500"}">
              <span class="sm:hidden">夜</span><span class="hidden sm:inline">夜班</span>${nightStaff}
            </button>
          </div>
        </div>
      `;
    }
    grid.appendChild(cell);
  }
}

function changeCalendarMonth(delta) {
  APP_STATE.calendarMonth += delta;
  if (APP_STATE.calendarMonth < 0) {
    APP_STATE.calendarMonth = 11;
    APP_STATE.calendarYear--;
  } else if (APP_STATE.calendarMonth > 11) {
    APP_STATE.calendarMonth = 0;
    APP_STATE.calendarYear++;
  }
  renderHistoryCalendar();
}

function toggleBatchId(docId, checked) {
  if (checked) APP_STATE.selectedBatchIds.add(docId);
  else APP_STATE.selectedBatchIds.delete(docId);
  document.getElementById("batch-count").innerText = APP_STATE.selectedBatchIds.size;
}

function selectAllCurrentMonthLogs() {
  if (!APP_STATE.currentMonthExistingIds || APP_STATE.currentMonthExistingIds.length === 0) {
    alert("本月尚無已存檔的值班日誌可供勾選！");
    return;
  }
  APP_STATE.currentMonthExistingIds.forEach(id => APP_STATE.selectedBatchIds.add(id));
  renderHistoryCalendar();
}

function clearAllBatchSelections() {
  APP_STATE.selectedBatchIds.clear();
  renderHistoryCalendar();
}

async function openHistoryShift(dateStr, shiftType) {
  if (APP_STATE.userProfile?.role === "supervisor") {
    alert("監造單位僅供檢視值班人員班表，無法瀏覽值班日誌內容。");
    return;
  }
  document.getElementById("select-shift-date").value = dateStr;
  document.getElementById("select-shift-type").value = shiftType;
  switchMainTab("log");
  await viewCurrentReadonly();
}

async function batchExportSelected() {
  if (APP_STATE.selectedBatchIds.size === 0) {
    alert("請先在月曆中勾選至少一筆已存檔的班別！");
    return;
  }
  if (typeof JSZip === "undefined") {
    alert("ZIP 壓縮元件尚未載入完成，請重新整理網頁後再試！");
    return;
  }

  showLoader(`正在產生 ${APP_STATE.selectedBatchIds.size} 份 Word 並打包壓縮為 ZIP...`);
  try {
    const zip = new JSZip();
    const sortedIds = Array.from(APP_STATE.selectedBatchIds).sort();
    let exportedCount = 0;

    for (const docId of sortedIds) {
      const snap = await db.collection("duty_logs").doc(docId).get();
      if (snap.exists) {
        const d = snap.data();
        const doc = buildDocxDocument(d);
        const blob = await window.docx.Packer.toBlob(doc);
        const rocCompact = formatROCDate(d.date).replace(/\./g, "");
        const fileName = `${rocCompact}_工程處值班日誌(${d.shift}).docx`;
        zip.file(fileName, blob);
        exportedCount++;
      }
    }

    if (exportedCount === 0) {
      hideLoader();
      alert("找不到可匯出的日誌檔案！");
      return;
    }

    const zipBlob = await zip.generateAsync({ type: "blob" });
    const stamp = getTodayStr().replace(/-/g, "");
    const zipName = `工程處值班日誌批次匯出_${stamp}_共${exportedCount}份.zip`;
    saveAs(zipBlob, zipName);

    await writeAuditLog("EXPORT_ADMIN", "批次打包匯出 ZIP", sortedIds.join(", "), `共匯出 ${exportedCount} 份 Word 至 ${zipName}`);
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("批次壓縮匯出失敗：" + err.message);
  }
}

async function handleRosterFileUpload(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;

  const apiKey = getEffectiveGeminiApiKey();
  if (!apiKey) {
    alert("尚未設定 Gemini API Key，請聯繫管理員於後台填入後再使用班表辨識！");
    return;
  }

  showLoader("正在解析班表檔案（支援 PDF 與各種圖檔）...");
  try {
    let base64Data = "";
    let mimeType = file.type || "image/jpeg";
    const fileNameLower = (file.name || "").toLowerCase();

    if (mimeType === "application/pdf" || fileNameLower.endsWith(".pdf")) {
      base64Data = await fileToBase64Raw(file);
      mimeType = "application/pdf";
    } else {
      const compressed = await compressImageToDataUrl(file, 1800, 0.92);
      base64Data = compressed.dataUrl.split(",")[1];
      mimeType = "image/jpeg";
    }

    const currentYear = APP_STATE.calendarYear;
    const currentMonth = APP_STATE.calendarMonth + 1;

    const promptText =
      `你是一個專業的繁體中文排班表解析器。這是一份「工程處值班表」（目前檢視月份為西元 ${currentYear} 年 ${currentMonth} 月）。\n` +
      `請辨識月曆格子中每一天的「早班」與「晚班」值班人員姓名，輸出純 JSON 格式，不要包含任何 markdown 標記。\n` +
      `資料結構規定如下：\n` +
      `{\n` +
      `  "entries": [\n` +
      `    { "date": "${currentYear}-${String(currentMonth).padStart(2, "0")}-01", "shift": "日班", "staffName": "侯俊成" },\n` +
      `    { "date": "${currentYear}-${String(currentMonth).padStart(2, "0")}-01", "shift": "夜班", "staffName": "簡大淵" }\n` +
      `  ]\n` +
      `}\n` +
      `解析規則（請務必嚴格遵守）：\n` +
      `1. 班別對應：班表上的「早班」請輸出為 "日班"；班表上的「晚班」請輸出為 "夜班"。若該日期的「早班(換班)」或「晚班(換班)」格子內有填寫姓名，請優先使用換班後的人員姓名。\n` +
      `2. 去除數字代號：班表上姓名後方通常帶有數字員工代號（例如「蔡俊辰91」、「呂慧嫻90」、「簡大淵6」），請務必將所有數字去除，staffName 欄位只能包含純中文姓名（例如「蔡俊辰」、「呂慧嫻」、「簡大淵」）。\n` +
      `3. 日期轉換：date 必須轉換為西元年 YYYY-MM-DD 格式（民國 116 年 = 西元 2027 年；例如 116年1月1日 轉為 2027-01-01；跨月的 12月29日～12月31日 轉為 2026-12-29～2026-12-31）。\n` +
      `4. 忽略統計表：請完全忽略文件最下方的「姓名 / 值班時數」統計表格，只解析上方月曆的每日排班。`;

    const partsPayload = [
      { text: promptText },
      { inline_data: { mime_type: mimeType, data: base64Data } }
    ];

    const resObj = await callGeminiJsonModel(apiKey, partsPayload, (mName) => {
      document.getElementById("loader-text").innerText = `正在使用 ${mName} 解析班表內容...`;
    });

    const entries = Array.isArray(resObj.parsed?.entries) ? resObj.parsed.entries : [];
    if (entries.length === 0) {
      hideLoader();
      alert("未能從班表檔案中辨識出有效的日期與值班人員，請確認檔案清晰度後重試！");
      return;
    }

    document.getElementById("loader-text").innerText = `已辨識 ${entries.length} 筆排班，正在寫入月曆資料庫...`;

    const batch = db.batch();
    let validCount = 0;
    const monthCounter = {};

    entries.forEach(item => {
      const dStr = String(item.date || "").trim();
      let sStr = String(item.shift || "").trim();
      if (sStr === "早班") sStr = "日班";
      if (sStr === "晚班") sStr = "夜班";

      const cleanName = String(item.staffName || "")
        .replace(/[0-9０-９]/g, "")
        .replace(/\s+/g, "")
        .trim();

      if (!/^\d{4}-\d{2}-\d{2}$/.test(dStr)) return;
      if (sStr !== "日班" && sStr !== "夜班") return;
      if (!cleanName) return;

      const ym = dStr.slice(0, 7);
      monthCounter[ym] = (monthCounter[ym] || 0) + 1;

      const docId = getShiftDocId(dStr, sStr);
      const rosterRef = db.collection("duty_rosters").doc(docId);
      batch.set(rosterRef, {
        date: dStr,
        shift: sStr,
        staffName: cleanName,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
      validCount++;
    });

    if (validCount === 0) {
      hideLoader();
      alert("解析後的資料格式不符，請確認班表內容是否清晰！");
      return;
    }

    await batch.commit();

    let dominantYm = "";
    let maxCnt = 0;
    Object.entries(monthCounter).forEach(([ym, cnt]) => {
      if (cnt > maxCnt) {
        maxCnt = cnt;
        dominantYm = ym;
      }
    });
    if (dominantYm) {
      const [y, m] = dominantYm.split("-").map(Number);
      APP_STATE.calendarYear = y;
      APP_STATE.calendarMonth = m - 1;
    }

    await writeAuditLog("ROSTER_USER", "上傳班表自動填入", dominantYm || `${currentYear}-${currentMonth}`, `匯入 ${validCount} 筆值班人員（檔案：${file.name}）`);

    hideLoader();
    alert(`班表解析完成！已成功匯入 ${validCount} 筆值班人員姓名至歷史月曆。`);
    await renderHistoryCalendar();
  } catch (err) {
    hideLoader();
    alert("班表解析失敗：" + err.message + "\n\n（若顯示權限不足，請確認 Firebase Firestore 規則已開放 duty_rosters 集合讀寫）");
  }
}

// ============================================================================
// === [模組 11] 管理員後台控制 ===
// ============================================================================
async function loadAdminDashboard() {
  showLoader("讀取使用者清單、鎖定狀態與系統設定...");
  try {
    const sysSnap = await db.collection("settings").doc("global").get();
    document.getElementById("toggle-auto-approve").checked =
      sysSnap.exists && sysSnap.data().autoApproveStaff === true;

    const historyEditEnabled = sysSnap.exists ? (sysSnap.data().allowHistoryEdit !== false) : true;
    APP_STATE.allowHistoryEdit = historyEditEnabled;
    document.getElementById("toggle-allow-history-edit").checked = historyEditEnabled;

    const auditNotifyEnabled = sysSnap.exists ? (sysSnap.data().autoAuditNotify !== false) : true;
    APP_STATE.autoAuditNotify = auditNotifyEnabled;
    document.getElementById("toggle-auto-audit-notify").checked = auditNotifyEnabled;

    const eventPhotosEnabled = sysSnap.exists ? (sysSnap.data().enableEventPhotos === true) : false;
    APP_STATE.enableEventPhotos = eventPhotosEnabled;
    const photoToggleEl = document.getElementById("toggle-enable-event-photos");
    if (photoToggleEl) photoToggleEl.checked = eventPhotosEnabled;

    if (sysSnap.exists && Array.isArray(sysSnap.data().reportUnits) && sysSnap.data().reportUnits.length > 0) {
      APP_STATE.reportUnits = sysSnap.data().reportUnits;
    }
    renderAdminUnitsList();
    await loadAdminRosterStaffPreview();

    const keyInput = document.getElementById("admin-gemini-key-input");
    const keyTag = document.getElementById("admin-key-status-tag");
    keyInput.type = "password";
    keyInput.value = APP_STATE.sharedGeminiApiKey || "";
    if (document.getElementById("admin-key-eye-icon")) {
      document.getElementById("admin-key-eye-icon").className = "fa-regular fa-eye";
    }
    if (keyTag) {
      if (APP_STATE.sharedGeminiApiKey) {
        keyTag.innerText = "已設定雲端共用金鑰（已隱藏）";
        keyTag.className = "text-xs px-2.5 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-800";
      } else {
        keyTag.innerText = "尚未設定金鑰";
        keyTag.className = "text-xs px-2.5 py-0.5 rounded-full font-bold bg-rose-100 text-rose-800";
      }
    }

    const usersSnap = await db.collection("users").orderBy("createdAt", "desc").get();
    const tbody = document.getElementById("admin-users-tbody");
    tbody.innerHTML = "";

    const presetDepts = ["工程處燈光科", "工程處土木科", "土木3號監造", "動力10號監造"];
    const adminsList = [];

    usersSnap.forEach(doc => {
      const u = doc.data();
      if (u.email) {
        APP_STATE.userNameByEmailMap[u.email.toLowerCase()] = u.name || u.email;
      }
      if (u.role === "admin" && u.status === "approved" && u.email) {
        adminsList.push({ name: u.name || u.email, email: u.email.trim().toLowerCase() });
      }

      const statusBadge = u.status === "approved"
        ? `<span class="px-2 py-0.5 rounded-full text-xs bg-emerald-100 text-emerald-800 font-bold">已通過</span>`
        : (u.status === "pending"
          ? `<span class="px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-800 font-bold">待審核</span>`
          : `<span class="px-2 py-0.5 rounded-full text-xs bg-rose-100 text-rose-800 font-bold">已拒絕</span>`);

      const roleName = u.role === "admin" ? "管理員" : (u.role === "supervisor" ? "監造單位" : "工程處人員");
      const currentDept = u.dept || "";
      const isPreset = presetDepts.includes(currentDept);

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="p-3 font-bold">${escapeHtml(u.name)}</td>
        <td class="p-3">
          <div class="flex flex-wrap items-center gap-1.5">
            <select onchange="handleAdminDeptPresetChange('${u.uid}', this)" class="px-2 py-1 text-xs border rounded bg-white">
              ${presetDepts.map(d => `<option value="${d}" ${currentDept === d ? "selected" : ""}>${d}</option>`).join("")}
              <option value="CUSTOM" ${!isPreset ? "selected" : ""}>自訂輸入</option>
            </select>
            <input type="text" id="admin-dept-input-${u.uid}" value="${escapeHtml(currentDept)}"
              class="w-32 px-2 py-1 text-xs border rounded bg-white" />
            <button type="button" onclick="adminSaveUserDept('${u.uid}')"
              class="px-2 py-1 bg-sky-600 hover:bg-sky-700 text-white text-xs rounded font-bold" title="儲存科別/單位變更">
              儲存
            </button>
          </div>
        </td>
        <td class="p-3 font-mono text-xs">${escapeHtml(u.email)}</td>
        <td class="p-3">${roleName}</td>
        <td class="p-3">${statusBadge}</td>
        <td class="p-3 space-x-1.5">
          ${u.status !== "approved" ? `<button onclick="adminUpdateUser('${u.uid}', {status:'approved'})" class="px-2.5 py-1 bg-emerald-600 text-white text-xs rounded hover:bg-emerald-700">核准</button>` : ""}
          ${u.status === "pending" ? `<button onclick="adminUpdateUser('${u.uid}', {status:'rejected'})" class="px-2.5 py-1 bg-rose-600 text-white text-xs rounded hover:bg-rose-700">拒絕</button>` : ""}
          ${u.role === "staff" && u.status === "approved" ? `<button onclick="adminUpdateUser('${u.uid}', {role:'admin'})" class="px-2.5 py-1 bg-amber-600 text-white text-xs rounded hover:bg-amber-700">設為管理員</button>` : ""}
          ${u.role === "admin" && u.uid !== APP_STATE.currentUser.uid ? `<button onclick="adminUpdateUser('${u.uid}', {role:'staff'})" class="px-2.5 py-1 bg-slate-500 text-white text-xs rounded hover:bg-slate-600">解除管理員</button>` : ""}
        </td>
      `;
      tbody.appendChild(tr);
    });

    APP_STATE.approvedAdminsCache = adminsList;
    initManualAuditRangeDefaults();
    renderManualAuditEmailTargets();

    await loadActiveLockouts();
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("載入管理後台失敗：" + err.message);
  }
}

async function loadActiveLockouts() {
  const container = document.getElementById("admin-active-lockouts-list");
  if (!container) return;

  try {
    const res = await fetch(CONFIG.GAS_WEB_APP_URL, {
      method: "POST",
      body: JSON.stringify({ action: "list_lockouts" })
    });
    const data = await res.json();
    const lockouts = Array.isArray(data?.lockouts) ? data.lockouts : [];

    if (lockouts.length === 0) {
      container.innerHTML = `<p class="text-xs text-slate-500">目前無鎖定中的帳號</p>`;
      return;
    }

    container.innerHTML = "";
    lockouts.forEach(item => {
      const em = (item.email || "").toLowerCase();
      const staffName = APP_STATE.userNameByEmailMap[em] || "";
      const displayPerson = staffName ? `${escapeHtml(staffName)}（${escapeHtml(em)}）` : escapeHtml(em);
      const row = document.createElement("div");
      row.className = "bg-white border border-rose-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs";
      row.innerHTML = `
        <div>
          <span class="font-bold text-rose-800">${displayPerson}</span>
          <span class="text-slate-600 ml-1">｜原因：${escapeHtml(item.reason || "連錯3次")}｜剩餘約 <strong>${Number(item.remainingSeconds || 0)}</strong> 秒</span>
          ${item.sourceFingerprint ? `<div class="font-mono text-[11px] text-slate-400">來源：${escapeHtml(item.sourceFingerprint)}</div>` : ""}
        </div>
        <button type="button" onclick="unlockSpecificAccount('${escapeHtml(em)}')"
          class="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg shrink-0">
          <i class="fa-solid fa-lock-open mr-1"></i>一鍵解鎖
        </button>
      `;
      container.appendChild(row);
    });
  } catch (err) {
    console.warn("查詢鎖定名單失敗:", err);
  }
}

async function unlockSpecificAccount(email) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail) return;

  showLoader(`正在解除 ${cleanEmail} 的鎖定...`);
  try {
    const res = await fetch(CONFIG.GAS_WEB_APP_URL, {
      method: "POST",
      body: JSON.stringify({ action: "clear_auth_lockout", email: cleanEmail })
    });
    const data = await res.json();
    await writeAuditLog("EXPORT_ADMIN", "管理員一鍵解除帳號鎖定", cleanEmail, "由管理員於鎖定名單點擊一鍵解鎖");
    await loadActiveLockouts();
    hideLoader();
    alert(data.message || `已解除 ${cleanEmail} 的鎖定狀態！`);
  } catch (err) {
    hideLoader();
    alert("解除鎖定失敗：" + err.message);
  }
}

async function adminManualUnlockAccount() {
  const email = (document.getElementById("admin-unlock-email")?.value || "").trim().toLowerCase();
  if (!email) {
    alert("請輸入要解除鎖定的帳號 Email！");
    return;
  }
  await unlockSpecificAccount(email);
  document.getElementById("admin-unlock-email").value = "";
}

async function updateAutoAuditNotifySetting() {
  const checked = document.getElementById("toggle-auto-audit-notify").checked;
  await db.collection("settings").doc("global").set({ autoAuditNotify: checked }, { merge: true });
  APP_STATE.autoAuditNotify = checked;
  await writeAuditLog("EXPORT_ADMIN", "切換 AI 每 5 分鐘自動稽核通報", "settings/global", `AI 自動稽核通報：${checked ? "開啟" : "關閉"}`);
}

async function loadAdminRosterStaffPreview() {
  const dateVal = document.getElementById("admin-roster-date")?.value || getTodayStr();
  const shiftVal = document.getElementById("admin-roster-shift")?.value || "日班";
  const docId = getShiftDocId(dateVal, shiftVal);
  const inputEl = document.getElementById("admin-roster-staff-input");
  if (!inputEl) return;

  try {
    const logSnap = await db.collection("duty_logs").doc(docId).get();
    if (logSnap.exists && logSnap.data().dutyStaffName) {
      inputEl.value = logSnap.data().dutyStaffName;
      return;
    }
    const rosterSnap = await db.collection("duty_rosters").doc(docId).get();
    inputEl.value = rosterSnap.exists ? (rosterSnap.data().staffName || "") : "";
  } catch (_) {}
}

async function adminSaveShiftStaffName() {
  const dateVal = document.getElementById("admin-roster-date")?.value;
  const shiftVal = document.getElementById("admin-roster-shift")?.value || "日班";
  const staffName = (document.getElementById("admin-roster-staff-input")?.value || "").trim();

  if (!dateVal || !staffName) {
    alert("請選擇日期並輸入值班人員姓名！");
    return;
  }

  const docId = getShiftDocId(dateVal, shiftVal);
  showLoader("正在更新當班值班人員姓名...");
  try {
    await db.collection("duty_rosters").doc(docId).set({
      date: dateVal,
      shift: shiftVal,
      staffName: staffName,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });

    const logRef = db.collection("duty_logs").doc(docId);
    const logSnap = await logRef.get();
    if (logSnap.exists) {
      await logRef.update({ dutyStaffName: staffName });
    }

    if (APP_STATE.currentLogData && getShiftDocId(APP_STATE.currentLogData.date, APP_STATE.currentLogData.shift) === docId) {
      APP_STATE.currentLogData.dutyStaffName = staffName;
      renderLogEditorUI(APP_STATE.isEditMode);
    }

    await writeAuditLog("ROSTER_USER", "管理員修改當班值班人", docId, `將 ${formatROCDate(dateVal)} ${shiftVal} 值班人員設為「${staffName}」`);
    hideLoader();
    alert(`已將 ${formatROCDate(dateVal)} ${shiftVal} 值班人員更新為「${staffName}」！`);
  } catch (err) {
    hideLoader();
    alert("更新失敗：" + err.message);
  }
}

async function autoLockExpiredShiftsOnPolicyOff() {
  const nowDate = new Date();
  const candidateDateStrs = Array.from(new Set([
    getTodayStr(),
    getDaysAgoStr(1),
    getDaysAgoStr(2)
  ]));
  const docIds = [];
  candidateDateStrs.forEach(dStr => {
    ["D", "N"].forEach(code => {
      const shiftType = code === "D" ? "日班" : "夜班";
      const bounds = getShiftWindowBoundsMs(dStr, shiftType, nowDate);
      if (bounds && nowDate.getTime() > bounds.lockAtMs) {
        docIds.push(`${dStr}_${code}`);
      }
    });
  });

  let lockedCount = 0;
  for (const docId of docIds) {
    try {
      const ref = db.collection("duty_logs").doc(docId);
      const snap = await ref.get();
      if (snap.exists && snap.data().isLocked !== true) {
        await ref.set({
          isLocked: true,
          autoLockedAt: nowDate.toLocaleString("zh-TW")
        }, { merge: true });
        lockedCount++;
      }
    } catch (_) {}
  }
  return lockedCount;
}

async function updateHistoryEditSetting() {
  const checked = document.getElementById("toggle-allow-history-edit").checked;
  await db.collection("settings").doc("global").set({ allowHistoryEdit: checked }, { merge: true });
  APP_STATE.allowHistoryEdit = checked;

  let autoLockedCount = 0;
  if (!checked) {
    autoLockedCount = await autoLockExpiredShiftsOnPolicyOff();
  }

  await writeAuditLog(
    "EXPORT_ADMIN",
    "切換歷史日誌修改權限",
    "settings/global",
    `測試階段開放修改歷史日誌：${checked ? "開啟" : "關閉（正式保護，交班30分鐘後自動封存）"}${!checked ? `；自動封存 ${autoLockedCount} 筆` : ""}`
  );

  if (APP_STATE.currentLogData) {
    const nowDate = new Date();
    if (!checked && isShiftAutoLockedByPolicy(APP_STATE.currentLogData, nowDate)) {
      APP_STATE.currentLogData.isLocked = true;
      if (APP_STATE.userProfile?.role !== "admin") {
        APP_STATE.isEditMode = false;
      }
    }
    renderLogEditorUI(APP_STATE.isEditMode);
  }
}

function handleAdminDeptPresetChange(uid, selectEl) {
  const inputEl = document.getElementById(`admin-dept-input-${uid}`);
  if (!inputEl) return;
  if (selectEl.value !== "CUSTOM") {
    inputEl.value = selectEl.value;
  } else {
    inputEl.focus();
  }
}

async function adminSaveUserDept(uid) {
  const inputEl = document.getElementById(`admin-dept-input-${uid}`);
  if (!inputEl) return;
  const newDept = inputEl.value.trim();
  if (!newDept) {
    alert("科別 / 單位不可為空！");
    return;
  }
  showLoader("正在更新人員科別/單位...");
  try {
    await db.collection("users").doc(uid).update({ dept: newDept });
    if (uid === APP_STATE.currentUser.uid) {
      APP_STATE.userProfile.dept = newDept;
      updateNavUserBadge();
    }
    await writeAuditLog("ROSTER_USER", "管理員更新人員科別/單位", uid, `科別/單位設為「${newDept}」`);
    hideLoader();
    alert(`已成功將科別/單位更新為「${newDept}」！`);
  } catch (err) {
    hideLoader();
    alert("更新失敗：" + err.message);
  }
}

function toggleAdminKeyVisibility() {
  const input = document.getElementById("admin-gemini-key-input");
  const icon = document.getElementById("admin-key-eye-icon");
  if (!input || !icon) return;
  if (input.type === "password") {
    input.type = "text";
    icon.className = "fa-regular fa-eye-slash";
  } else {
    input.type = "password";
    icon.className = "fa-regular fa-eye";
  }
}

async function adminSaveGeminiApiKey() {
  const keyInput = document.getElementById("admin-gemini-key-input");
  const newKey = keyInput.value.trim();
  if (!newKey) {
    alert("請輸入有效的 Gemini API Key！");
    return;
  }
  showLoader("正在將共用 Gemini API Key 儲存至 Firebase...");
  try {
    await db.collection("settings").doc("global").set({ geminiApiKey: newKey }, { merge: true });
    APP_STATE.sharedGeminiApiKey = newKey;
    keyInput.type = "password";
    if (document.getElementById("admin-key-eye-icon")) {
      document.getElementById("admin-key-eye-icon").className = "fa-regular fa-eye";
    }
    const keyTag = document.getElementById("admin-key-status-tag");
    if (keyTag) {
      keyTag.innerText = "已設定雲端共用金鑰（已隱藏）";
      keyTag.className = "text-xs px-2.5 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-800";
    }
    updateAiKeyBadgeStatus();
    await writeAuditLog("EXPORT_ADMIN", "更新共用 Gemini API Key", "settings/global", "管理員已更新雲端共用 AI 金鑰");
    hideLoader();
    alert("共用 Gemini API Key 已成功更新至 Firebase！所有值班同仁皆可直接使用 AI 辨識。");
  } catch (err) {
    hideLoader();
    alert("儲存失敗：" + err.message);
  }
}

function renderAdminUnitsList() {
  const container = document.getElementById("admin-units-list");
  if (!container) return;
  container.innerHTML = "";
  APP_STATE.reportUnits.forEach((unit, idx) => {
    const tag = document.createElement("span");
    tag.className = "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-white border border-slate-300 text-slate-700 shadow-sm";
    tag.innerHTML = `
      <span>${escapeHtml(unit)}</span>
      <button type="button" onclick="adminRemoveReportUnit(${idx})" class="text-rose-500 hover:text-rose-700" title="移除此單位">
        <i class="fa-solid fa-xmark"></i>
      </button>
    `;
    container.appendChild(tag);
  });
}

async function adminAddReportUnit() {
  const input = document.getElementById("admin-new-unit-input");
  const val = input.value.trim();
  if (!val) return;
  if (APP_STATE.reportUnits.includes(val)) {
    alert("此通報單位已存在清單中！");
    return;
  }
  APP_STATE.reportUnits.push(val);
  input.value = "";
  await saveReportUnitsToFirestore(`新增通報單位「${val}」`);
}

async function adminRemoveReportUnit(idx) {
  const removed = APP_STATE.reportUnits[idx];
  if (!confirm(`確定要移除「${removed}」嗎？`)) return;
  APP_STATE.reportUnits.splice(idx, 1);
  await saveReportUnitsToFirestore(`移除通報單位「${removed}」`);
}

async function saveReportUnitsToFirestore(auditDetail = "更新常用通報單位") {
  showLoader("更新常用通報單位清單...");
  try {
    await db.collection("settings").doc("global").set({ reportUnits: APP_STATE.reportUnits }, { merge: true });
    renderAdminUnitsList();
    renderReportUnitDropdown();
    await writeAuditLog("EXPORT_ADMIN", "更新常用通報單位", "settings/global", auditDetail);
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("更新失敗：" + err.message);
  }
}

async function updateAutoApproveSetting() {
  const checked = document.getElementById("toggle-auto-approve").checked;
  await db.collection("settings").doc("global").set({ autoApproveStaff: checked }, { merge: true });
  await writeAuditLog("EXPORT_ADMIN", "切換工程處免審核開關", "settings/global", `工程處信箱免審核：${checked ? "開啟" : "關閉"}`);
}

async function updateEventPhotosFeatureSetting() {
  const el = document.getElementById("toggle-enable-event-photos");
  if (!el) return;
  const checked = !!el.checked;
  await db.collection("settings").doc("global").set({ enableEventPhotos: checked }, { merge: true });
  APP_STATE.enableEventPhotos = checked;
  const photoSec = document.getElementById("event-photos-section");
  if (photoSec) {
    photoSec.classList.toggle("hidden", !checked);
  }
  if (checked && APP_STATE.currentLogData) {
    renderEventPhotos(APP_STATE.isEditMode);
  }
  await writeAuditLog("EXPORT_ADMIN", "切換現場處理照片紀錄功能", "settings/global", `現場處理照片紀錄：${checked ? "開啟" : "關閉"}`);
}

async function adminUpdateUser(uid, updates) {
  showLoader("更新使用者權限...");
  await db.collection("users").doc(uid).update(updates);
  await writeAuditLog("ROSTER_USER", "管理員更新人員權限/審核", uid, JSON.stringify(updates));
  await loadAdminDashboard();
}

// ============================================================================
// === [模組 11-B] 管理員專屬：自選時間區間手動 AI 稽核、HTML 報告、Word 匯出與寄信 ===
// ============================================================================
function getCurrentTimeHHMM() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function initManualAuditRangeDefaults() {
  const sDateEl = document.getElementById("ai-audit-start-date");
  const sTimeEl = document.getElementById("ai-audit-start-time");
  const eDateEl = document.getElementById("ai-audit-end-date");
  const eTimeEl = document.getElementById("ai-audit-end-time");
  if (!sDateEl || !sTimeEl || !eDateEl || !eTimeEl) return;

  const today = getTodayStr();
  if (!sDateEl.value) sDateEl.value = today;
  if (!sTimeEl.value) sTimeEl.value = "00:00";
  if (!eDateEl.value) eDateEl.value = today;
  if (!eTimeEl.value) eTimeEl.value = getCurrentTimeHHMM();
}

function applyManualAuditPreset(presetKey) {
  const now = new Date();
  const sDateEl = document.getElementById("ai-audit-start-date");
  const sTimeEl = document.getElementById("ai-audit-start-time");
  const eDateEl = document.getElementById("ai-audit-end-date");
  const eTimeEl = document.getElementById("ai-audit-end-time");
  if (!sDateEl || !sTimeEl || !eDateEl || !eTimeEl) return;

  const toDateStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const toTimeStr = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

  if (presetKey === "1h") {
    const start = new Date(now.getTime() - 60 * 60 * 1000);
    sDateEl.value = toDateStr(start);
    sTimeEl.value = toTimeStr(start);
    eDateEl.value = toDateStr(now);
    eTimeEl.value = toTimeStr(now);
  } else if (presetKey === "24h") {
    const start = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    sDateEl.value = toDateStr(start);
    sTimeEl.value = toTimeStr(start);
    eDateEl.value = toDateStr(now);
    eTimeEl.value = toTimeStr(now);
  } else if (presetKey === "today") {
    const today = toDateStr(now);
    sDateEl.value = today;
    sTimeEl.value = "00:00";
    eDateEl.value = today;
    eTimeEl.value = toTimeStr(now);
  } else if (presetKey === "dayShift") {
    const today = toDateStr(now);
    sDateEl.value = today;
    sTimeEl.value = "08:30";
    eDateEl.value = today;
    eTimeEl.value = "20:30";
  } else if (presetKey === "nightShift") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 20, 30, 0);
    if (now.getHours() < 8 || (now.getHours() === 8 && now.getMinutes() <= 30)) {
      start.setDate(start.getDate() - 1);
    }
    const end = new Date(start.getTime() + 12 * 60 * 60 * 1000);
    sDateEl.value = toDateStr(start);
    sTimeEl.value = "20:30";
    eDateEl.value = toDateStr(end);
    eTimeEl.value = "08:30";
  }
}

function parseAuditRecordTimestampMs(item) {
  if (item?.createdAt) {
    if (typeof item.createdAt.toMillis === "function") return item.createdAt.toMillis();
    if (item.createdAt.seconds) return Number(item.createdAt.seconds) * 1000;
  }
  if (item?.timestampStr) {
    const cleaned = String(item.timestampStr)
      .replace(/\s+/g, " ")
      .replace("上午", "AM")
      .replace("中午", "PM")
      .replace("下午", "PM")
      .trim();
    const parsed = new Date(cleaned).getTime();
    if (!Number.isNaN(parsed)) return parsed;
  }
  if (item?.logDate) {
    const fallback = new Date(`${item.logDate}T00:00:00`).getTime();
    if (!Number.isNaN(fallback)) return fallback;
  }
  return 0;
}

function computeLocalAuditMetrics(logs) {
  let loginSuccess = 0;
  let logoutCount = 0;
  let authFailed = 0;
  let lockEvents = 0;
  let dataMutations = 0;
  let exportCount = 0;

  const accountSet = new Set();
  const deviceSet = new Set();
  const byActor = {};

  logs.forEach(r => {
    const actorKey = `${r.operatorName || "未知人員"}（${r.operatorEmail || r.operatorUid || "匿名"}）`;
    accountSet.add(actorKey);
    if (r.sourceFingerprint) deviceSet.add(r.sourceFingerprint);

    if (!byActor[actorKey]) {
      byActor[actorKey] = {
        actor: actorKey,
        dept: r.operatorDept || "未標示",
        total: 0,
        success: 0,
        failed: 0,
        devices: new Set()
      };
    }
    byActor[actorKey].total += 1;
    if (r.sourceFingerprint) byActor[actorKey].devices.add(r.sourceFingerprint);

    const status = String(r.resultStatus || "SUCCESS");
    const action = String(r.actionLabel || "");
    const cat = String(r.category || "");

    if (status === "LOCKED" || action.includes("封鎖") || action.includes("鎖定")) {
      lockEvents += 1;
    }
    if (status.startsWith("FAILED_") || action.includes("錯誤") || action.includes("失敗")) {
      authFailed += 1;
      byActor[actorKey].failed += 1;
    } else {
      byActor[actorKey].success += 1;
    }

    if (action.includes("登入驗證通過")) loginSuccess += 1;
    if (action.includes("登出")) logoutCount += 1;
    if (cat === "LOG" || cat === "SUPERVISOR" || cat === "ROSTER_USER") dataMutations += 1;
    if (action.includes("匯出") || action.includes("寄送")) exportCount += 1;
  });

  const actorSummaries = Object.values(byActor).map(a => ({
    actor: a.actor,
    dept: a.dept,
    total: a.total,
    success: a.success,
    failed: a.failed,
    devices: Array.from(a.devices)
  }));

  return {
    totalLogs: logs.length,
    loginSuccess,
    logoutCount,
    authFailed,
    lockEvents,
    dataMutations,
    exportCount,
    accountCount: accountSet.size,
    deviceCount: deviceSet.size,
    actorSummaries
  };
}

function buildManualAuditPrompt(rangeLabel, categoryLabel, logs, metrics) {
  return (
    "你是桃園國際機場公司工程處值班日誌系統的資安與作業稽核分析 AI。\n" +
    "請針對管理員自選時間區間內的稽核紀錄進行深度分析，並嚴格輸出純 JSON（不得包含 ```json 或 markdown 標記）。\n" +
    "請完整涵蓋以下 6 大區塊所需的分析結果：\n" +
    "1. 整體風險評級與摘要（riskLevel：高 / 中 / 低 / 無異常；summary：2～4 句白話摘要）\n" +
    "2. 異常與可疑行為明細（findings 陣列，每項包含 severity、time、target、reason、actionSuggestion；若無顯著異常請回傳空陣列 [] 並在 summary 說明，或將輕微觀察列為低風險）\n" +
    "3. 人員與來源裝置軌跡觀察（deviceObservations 陣列，每項包含 actor、summary；協助比對桌機/手機交錯、多裝置切換或缺漏來源指紋是否為正常值班/測試）\n" +
    "4. 建議後續處置清單（recommendations 字串陣列，列出 2～5 條具體可執行行動）\n\n" +
    "JSON 結構如下：\n" +
    "{\n" +
    '  "riskLevel": "高 / 中 / 低 / 無異常",\n' +
    '  "summary": "2～4句白話摘要",\n' +
    '  "findings": [\n' +
    '    { "severity": "低風險", "time": "時間", "target": "涉及帳號或對象", "reason": "異常原因判讀", "actionSuggestion": "建議處置方式" }\n' +
    "  ],\n" +
    '  "deviceObservations": [\n' +
    '    { "actor": "人員與信箱", "summary": "操作次數、成功/失敗與來源裝置指紋觀察" }\n' +
    "  ],\n" +
    '  "recommendations": ["建議處置1", "建議處置2"]\n' +
    "}\n\n" +
    `稽核區間：${rangeLabel}\n` +
    `篩選類別：${categoryLabel}\n` +
    `統計指標：${JSON.stringify({
      totalLogs: metrics.totalLogs,
      loginSuccess: metrics.loginSuccess,
      logoutCount: metrics.logoutCount,
      authFailed: metrics.authFailed,
      lockEvents: metrics.lockEvents,
      dataMutations: metrics.dataMutations,
      exportCount: metrics.exportCount,
      accountCount: metrics.accountCount,
      deviceCount: metrics.deviceCount
    })}\n\n` +
    "區間內稽核明細（依時間先後）：\n" +
    JSON.stringify(logs, null, 2)
  );
}

async function runManualAiAuditAnalysis() {
  if (APP_STATE.userProfile?.role !== "admin") return;

  initManualAuditRangeDefaults();
  const sDate = document.getElementById("ai-audit-start-date").value;
  const sTime = document.getElementById("ai-audit-start-time").value || "00:00";
  const eDate = document.getElementById("ai-audit-end-date").value;
  const eTime = document.getElementById("ai-audit-end-time").value || "23:59";
  const category = document.getElementById("ai-audit-category").value || "ALL";

  if (!sDate || !eDate) {
    alert("請先選擇「起始日期」與「結束日期」！");
    return;
  }

  const startMs = new Date(`${sDate}T${sTime}:00`).getTime();
  const endMs = new Date(`${eDate}T${eTime}:59`).getTime();

  if (Number.isNaN(startMs) || Number.isNaN(endMs) || startMs > endMs) {
    alert("起訖日期與時間區間無效，請確認起始時間早於或等於結束時間！");
    return;
  }

  const apiKey = getEffectiveGeminiApiKey();
  if (!apiKey) {
    alert("尚未設定 Gemini API Key，請先於管理後台設定共用金鑰或於 AI 工作台切換本機金鑰！");
    return;
  }

  const rangeLabel = `${sDate.replace(/-/g, "/")} ${sTime} ～ ${eDate.replace(/-/g, "/")} ${eTime}`;
  const categoryLabel = category === "ALL" ? "全部類別" : getCategoryLabel(category);

  showLoader("正在讀取區間內稽核紀錄並執行 AI 分析...");
  try {
    const snap = await db.collection("audit_logs").orderBy("createdAt", "desc").limit(500).get();
    const filteredLogs = [];

    snap.forEach(doc => {
      const item = doc.data();
      if (category !== "ALL" && item.category !== category) return;
      const tsMs = parseAuditRecordTimestampMs(item);
      if (tsMs >= startMs && tsMs <= endMs) {
        filteredLogs.push({
          timestampStr: item.timestampStr || item.logDate || "",
          operatorName: item.operatorName || "",
          operatorEmail: item.operatorEmail || "",
          operatorDept: item.operatorDept || "",
          operatorRole: item.operatorRole || "",
          category: item.category || "",
          actionLabel: item.actionLabel || "",
          targetId: item.targetId || "",
          resultStatus: item.resultStatus || "SUCCESS",
          sourceFingerprint: item.sourceFingerprint || "",
          detailText: item.detailText || "",
          _tsMs: tsMs
        });
      }
    });

    filteredLogs.sort((a, b) => a._tsMs - b._tsMs);
    const cleanLogsForAi = filteredLogs.map(({ _tsMs, ...rest }) => rest);
    const metrics = computeLocalAuditMetrics(cleanLogsForAi);

    let aiAnalysis = {
      riskLevel: cleanLogsForAi.length === 0 ? "無異常" : "低",
      summary: cleanLogsForAi.length === 0
        ? `所選區間（${rangeLabel}）內查無操作稽核紀錄，系統無異常活動。`
        : `所選區間（${rangeLabel}）共納入 ${cleanLogsForAi.length} 筆紀錄，整體運作大致正常。`,
      findings: [],
      deviceObservations: metrics.actorSummaries.map(a => ({
        actor: a.actor,
        summary: `共 ${a.total} 筆操作（成功 ${a.success}／失敗 ${a.failed}），來源裝置：${a.devices.length ? a.devices.join("、") : "未帶來源指紋"}`
      })),
      recommendations: ["持續留意高權限設定異動、連續登入/驗證碼失敗與非值班時段操作。"]
    };

    if (cleanLogsForAi.length > 0) {
      const prompt = buildManualAuditPrompt(rangeLabel, categoryLabel, cleanLogsForAi, metrics);
      const resObj = await callGeminiJsonModel(apiKey, [{ text: prompt }], (mName) => {
        document.getElementById("loader-text").innerText = `正在使用 ${mName} 產出 AI 稽核報告...`;
      });
      aiAnalysis = {
        riskLevel: resObj.parsed?.riskLevel || "低",
        summary: resObj.parsed?.summary || aiAnalysis.summary,
        findings: Array.isArray(resObj.parsed?.findings) ? resObj.parsed.findings : [],
        deviceObservations: Array.isArray(resObj.parsed?.deviceObservations) && resObj.parsed.deviceObservations.length > 0
          ? resObj.parsed.deviceObservations
          : aiAnalysis.deviceObservations,
        recommendations: Array.isArray(resObj.parsed?.recommendations) && resObj.parsed.recommendations.length > 0
          ? resObj.parsed.recommendations
          : aiAnalysis.recommendations
      };
    }

    const reportObj = {
      systemName: "桃園國際機場公司工程處值班日誌填報系統",
      reportType: "手動區間稽核",
      rangeLabel,
      categoryLabel,
      generatedAt: new Date().toLocaleString("zh-TW"),
      operatorName: APP_STATE.userProfile?.name || "",
      operatorEmail: APP_STATE.userProfile?.email || "",
      metrics,
      analysis: aiAnalysis
    };

    APP_STATE.currentManualAuditReport = reportObj;
    renderManualAuditReportHtml(reportObj);
    renderManualAuditEmailTargets();

    document.getElementById("manual-ai-report-container").classList.remove("hidden");

    await writeAuditLog(
      "EXPORT_ADMIN",
      "執行手動 AI 區間稽核",
      rangeLabel,
      `類別：${categoryLabel}；分析紀錄：${cleanLogsForAi.length} 筆；風險等級：${aiAnalysis.riskLevel}`
    );

    hideLoader();
  } catch (err) {
    hideLoader();
    alert("執行手動 AI 稽核失敗：" + err.message);
  }
}

function getRiskBadgeClass(riskLevel) {
  const r = String(riskLevel || "");
  if (r.includes("高")) return "bg-rose-100 text-rose-800 border-rose-300";
  if (r.includes("中")) return "bg-amber-100 text-amber-900 border-amber-300";
  if (r.includes("低")) return "bg-sky-100 text-sky-900 border-sky-300";
  return "bg-emerald-100 text-emerald-900 border-emerald-300";
}

function renderManualAuditReportHtml(rep) {
  const box = document.getElementById("manual-ai-report-html");
  if (!box || !rep) return;

  const { metrics, analysis } = rep;
  const badgeCls = getRiskBadgeClass(analysis.riskLevel);

  const findingsHtml = (analysis.findings && analysis.findings.length > 0)
    ? analysis.findings.map((f, idx) => `
        <div class="border border-slate-200 rounded-xl p-3.5 bg-slate-50/70 space-y-1.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-bold text-slate-900">${idx + 1}. ${escapeHtml(f.target || "未標示對象")}</span>
            <span class="px-2.5 py-0.5 rounded-full text-xs font-bold border ${getRiskBadgeClass(f.severity)}">${escapeHtml(f.severity || "觀察")}</span>
          </div>
          <p class="text-xs text-slate-500 font-mono">發生時間：${escapeHtml(f.time || "未標示")}</p>
          <p class="text-xs sm:text-sm text-slate-800"><strong class="text-slate-900">異常原因判讀：</strong>${escapeHtml(f.reason || "")}</p>
          <p class="text-xs sm:text-sm text-indigo-900"><strong class="text-indigo-950">建議處置方式：</strong>${escapeHtml(f.actionSuggestion || "")}</p>
        </div>
      `).join("")
    : `<div class="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-medium">
         本區間查無顯著異常行為。
       </div>`;

  const obsHtml = (analysis.deviceObservations && analysis.deviceObservations.length > 0)
    ? analysis.deviceObservations.map(obs => `
        <li class="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 text-xs sm:text-sm">
          <span class="font-bold text-slate-900">${escapeHtml(obs.actor || "未知人員")}：</span>
          <span class="text-slate-700">${escapeHtml(obs.summary || "")}</span>
        </li>
      `).join("")
    : `<li class="text-xs text-slate-500">無人員與裝置軌跡資料</li>`;

  const recHtml = (analysis.recommendations && analysis.recommendations.length > 0)
    ? analysis.recommendations.map((rec, i) => `
        <li class="flex items-start gap-2 text-xs sm:text-sm text-slate-800">
          <span class="w-5 h-5 rounded-full bg-purple-700 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">${i + 1}</span>
          <span>${escapeHtml(rec)}</span>
        </li>
      `).join("")
    : `<li class="text-xs text-slate-500">暫無額外處置建議</li>`;

  box.innerHTML = `
    <div class="bg-slate-900 text-white rounded-xl p-4 space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h4 class="text-base sm:text-lg font-extrabold tracking-wide">【${escapeHtml(rep.systemName)}】AI 操作稽核分析報告</h4>
        <span class="px-3 py-1 rounded-full text-xs font-bold bg-purple-600 text-white">${escapeHtml(rep.reportType)}</span>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs text-slate-300 pt-1">
        <div><strong class="text-sky-300">稽核區間：</strong>${escapeHtml(rep.rangeLabel)}</div>
        <div><strong class="text-sky-300">產生時間：</strong>${escapeHtml(rep.generatedAt)}</div>
        <div><strong class="text-sky-300">執行人員：</strong>${escapeHtml(rep.operatorName)}（管理員）</div>
        <div><strong class="text-sky-300">分析紀錄數：</strong>共 ${metrics.totalLogs} 筆（${escapeHtml(rep.categoryLabel)}）</div>
      </div>
    </div>

    <div class="border border-slate-200 rounded-xl p-4 space-y-2 bg-white">
      <div class="flex flex-wrap items-center gap-2">
        <h5 class="font-bold text-sm sm:text-base text-slate-900">一、整體風險評級與摘要總結</h5>
        <span class="px-3 py-0.5 rounded-full text-xs font-extrabold border ${badgeCls}">風險等級：${escapeHtml(analysis.riskLevel)}</span>
      </div>
      <p class="text-xs sm:text-sm text-slate-700 leading-relaxed">${escapeHtml(analysis.summary)}</p>
    </div>

    <div class="border border-slate-200 rounded-xl p-4 space-y-3 bg-white">
      <h5 class="font-bold text-sm sm:text-base text-slate-900">二、關鍵指標統計（KPI 摘要）</h5>
      <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-center">
        <div class="bg-slate-50 border rounded-lg p-2">
          <div class="text-[11px] text-slate-500">總操作筆數</div>
          <div class="text-base font-extrabold text-slate-900">${metrics.totalLogs}</div>
        </div>
        <div class="bg-emerald-50 border border-emerald-200 rounded-lg p-2">
          <div class="text-[11px] text-emerald-700">登入成功</div>
          <div class="text-base font-extrabold text-emerald-800">${metrics.loginSuccess}</div>
        </div>
        <div class="bg-slate-50 border rounded-lg p-2">
          <div class="text-[11px] text-slate-600">登出次數</div>
          <div class="text-base font-extrabold text-slate-800">${metrics.logoutCount}</div>
        </div>
        <div class="bg-rose-50 border border-rose-200 rounded-lg p-2">
          <div class="text-[11px] text-rose-700">驗證失敗</div>
          <div class="text-base font-extrabold text-rose-800">${metrics.authFailed}</div>
        </div>
        <div class="bg-amber-50 border border-amber-200 rounded-lg p-2">
          <div class="text-[11px] text-amber-800">鎖定事件</div>
          <div class="text-base font-extrabold text-amber-900">${metrics.lockEvents}</div>
        </div>
        <div class="bg-sky-50 border border-sky-200 rounded-lg p-2">
          <div class="text-[11px] text-sky-700">資料異動</div>
          <div class="text-base font-extrabold text-sky-900">${metrics.dataMutations}</div>
        </div>
        <div class="bg-indigo-50 border border-indigo-200 rounded-lg p-2">
          <div class="text-[11px] text-indigo-700">匯出/寄送</div>
          <div class="text-base font-extrabold text-indigo-900">${metrics.exportCount}</div>
        </div>
        <div class="bg-purple-50 border border-purple-200 rounded-lg p-2">
          <div class="text-[11px] text-purple-700">來源裝置數</div>
          <div class="text-base font-extrabold text-purple-900">${metrics.deviceCount}</div>
        </div>
      </div>
    </div>

    <div class="border border-slate-200 rounded-xl p-4 space-y-2.5 bg-white">
      <h5 class="font-bold text-sm sm:text-base text-slate-900">三、異常與可疑行為明細（Findings）</h5>
      <div class="space-y-2.5">${findingsHtml}</div>
    </div>

    <div class="border border-slate-200 rounded-xl p-4 space-y-2.5 bg-white">
      <h5 class="font-bold text-sm sm:text-base text-slate-900">四、人員與來源裝置軌跡觀察</h5>
      <ul class="space-y-2">${obsHtml}</ul>
    </div>

    <div class="border border-slate-200 rounded-xl p-4 space-y-2.5 bg-purple-50/40">
      <h5 class="font-bold text-sm sm:text-base text-slate-900">五、建議後續處置清單</h5>
      <ul class="space-y-2">${recHtml}</ul>
    </div>
  `;
}

function closeManualAiReport() {
  APP_STATE.currentManualAuditReport = null;
  document.getElementById("manual-ai-report-container").classList.add("hidden");
  document.getElementById("manual-audit-email-panel").classList.add("hidden");
}

function toggleManualAuditEmailPanel() {
  const panel = document.getElementById("manual-audit-email-panel");
  panel.classList.toggle("hidden");
  if (!panel.classList.contains("hidden")) {
    renderManualAuditEmailTargets();
  }
}

async function renderManualAuditEmailTargets() {
  const wrap = document.getElementById("manual-audit-admin-checkboxes");
  if (!wrap) return;

  if (!APP_STATE.approvedAdminsCache || APP_STATE.approvedAdminsCache.length === 0) {
    try {
      const snap = await db.collection("users").where("role", "==", "admin").where("status", "==", "approved").get();
      const list = [];
      snap.forEach(doc => {
        const d = doc.data();
        if (d.email) list.push({ name: d.name || d.email, email: d.email.trim().toLowerCase() });
      });
      APP_STATE.approvedAdminsCache = list;
    } catch (_) {}
  }

  const curEmail = (APP_STATE.userProfile?.email || APP_STATE.currentUser?.email || "").toLowerCase();
  const candidates = [...(APP_STATE.approvedAdminsCache || [])];
  if (curEmail && !candidates.some(c => c.email === curEmail)) {
    candidates.unshift({ name: APP_STATE.userProfile?.name || curEmail, email: curEmail });
  }

  if (candidates.length === 0) {
    wrap.innerHTML = `<span class="text-xs text-slate-500">查無已核准管理員，請於下方自訂收件信箱。</span>`;
    return;
  }

  wrap.innerHTML = candidates.map((adm, idx) => {
    const checked = adm.email === curEmail || idx === 0;
    return `
      <label class="inline-flex items-center gap-1.5 bg-white border border-teal-200 px-2.5 py-1 rounded-lg cursor-pointer">
        <input type="checkbox" class="manual-audit-admin-chk w-3.5 h-3.5 text-teal-700 rounded" value="${escapeHtml(adm.email)}" ${checked ? "checked" : ""} />
        <span class="font-bold">${escapeHtml(adm.name)}</span>
        <span class="font-mono text-[11px] text-slate-500">(${escapeHtml(adm.email)})</span>
      </label>
    `;
  }).join("");
}

function buildManualAuditPlainTextSummary(rep) {
  const { metrics, analysis } = rep;
  let txt =
    `【${rep.systemName}】AI 操作稽核分析報告（${rep.reportType}）\n` +
    `稽核區間：${rep.rangeLabel}\n` +
    `產生時間：${rep.generatedAt}\n` +
    `執行人員：${rep.operatorName}（${rep.operatorEmail}）\n` +
    `分析紀錄數：共 ${metrics.totalLogs} 筆（${rep.categoryLabel}）\n\n` +
    `一、整體風險評級與摘要\n` +
    `風險等級：${analysis.riskLevel}\n` +
    `摘要：${analysis.summary}\n\n` +
    `二、關鍵統計摘要\n` +
    `總筆數 ${metrics.totalLogs}｜登入成功 ${metrics.loginSuccess}｜登出 ${metrics.logoutCount}｜驗證失敗 ${metrics.authFailed}｜鎖定 ${metrics.lockEvents}｜資料異動 ${metrics.dataMutations}｜匯出/寄送 ${metrics.exportCount}｜來源裝置 ${metrics.deviceCount}\n\n` +
    `三、異常與可疑行為明細\n`;

  if (!analysis.findings || analysis.findings.length === 0) {
    txt += "本區間查無顯著異常行為。\n";
  } else {
    analysis.findings.forEach((f, idx) => {
      txt += `${idx + 1}. [${f.severity || "觀察"}] ${f.target || ""}（${f.time || ""}）\n   原因：${f.reason || ""}\n   處置：${f.actionSuggestion || ""}\n`;
    });
  }

  txt += `\n四、人員與來源裝置軌跡觀察\n`;
  (analysis.deviceObservations || []).forEach(obs => {
    txt += `• ${obs.actor || ""}：${obs.summary || ""}\n`;
  });

  txt += `\n五、建議後續處置清單\n`;
  (analysis.recommendations || []).forEach((rec, idx) => {
    txt += `${idx + 1}. ${rec}\n`;
  });

  return txt;
}

async function sendManualAuditReportEmail() {
  const rep = APP_STATE.currentManualAuditReport;
  if (!rep) {
    alert("請先執行 AI 稽核產出報告！");
    return;
  }

  const checkedEmails = Array.from(document.querySelectorAll(".manual-audit-admin-chk:checked"))
    .map(el => el.value.trim().toLowerCase())
    .filter(Boolean);

  const customRaw = (document.getElementById("manual-audit-custom-emails")?.value || "");
  const customEmails = customRaw.split(",")
    .map(s => s.trim().toLowerCase())
    .filter(s => s && s.includes("@"));

  const recipients = Array.from(new Set([...checkedEmails, ...customEmails]));
  if (recipients.length === 0) {
    alert("請至少勾選一位管理員或輸入有效的收件信箱！");
    return;
  }

  showLoader("正在寄送 AI 操作稽核報告至管理員信箱...");
  try {
    const plainBody = buildManualAuditPlainTextSummary(rep);
    const res = await fetch(CONFIG.GAS_WEB_APP_URL, {
      method: "POST",
      body: JSON.stringify({
        action: "send_audit_report_email",
        toEmails: recipients,
        subject: `【工程處值班系統 AI 稽核報告｜風險：${rep.analysis.riskLevel}】${rep.rangeLabel}`,
        reportText: plainBody
      })
    });
    const data = await res.json();
    if (!data.success) {
      throw new Error(data.message || "寄送失敗");
    }

    await writeAuditLog(
      "EXPORT_ADMIN",
      "寄送手動 AI 稽核報告",
      rep.rangeLabel,
      `寄送至：${recipients.join(", ")}；風險等級：${rep.analysis.riskLevel}`
    );

    hideLoader();
    alert(`AI 稽核報告已成功寄送至：${recipients.join("、")}`);
  } catch (err) {
    hideLoader();
    alert("寄送稽核報告失敗：" + err.message);
  }
}

async function exportManualAuditReportWord() {
  const rep = APP_STATE.currentManualAuditReport;
  if (!rep) {
    alert("請先執行 AI 稽核產出報告！");
    return;
  }

  showLoader("正在產生 AI 稽核報告 Word 檔案...");
  try {
    const { Document, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, BorderStyle, AlignmentType } = window.docx;
    const thinB = { style: BorderStyle.SINGLE, size: 4, color: "64748B" };
    const { metrics, analysis } = rep;

    const makePara = (text, opts = {}) => new Paragraph({
      spacing: { before: 40, after: 40, line: 220 },
      ...opts,
      children: [new TextRun({
        text: String(text || ""),
        font: "Microsoft JhengHei",
        size: opts.size || 20,
        bold: !!opts.bold
      })]
    });

    const kpiRows = [
      new TableRow({
        children: ["總操作筆數", "登入成功", "登出次數", "驗證失敗", "鎖定事件", "資料異動", "匯出/寄送", "來源裝置數"].map(h =>
          new TableCell({
            margins: { top: 45, bottom: 45, left: 50, right: 50 },
            borders: { top: thinB, bottom: thinB, left: thinB, right: thinB },
            children: [makePara(h, { alignment: AlignmentType.CENTER, bold: true, size: 18, spacing: { before: 0, after: 0 } })]
          })
        )
      }),
      new TableRow({
        children: [
          metrics.totalLogs,
          metrics.loginSuccess,
          metrics.logoutCount,
          metrics.authFailed,
          metrics.lockEvents,
          metrics.dataMutations,
          metrics.exportCount,
          metrics.deviceCount
        ].map(v =>
          new TableCell({
            margins: { top: 45, bottom: 45, left: 50, right: 50 },
            borders: { top: thinB, bottom: thinB, left: thinB, right: thinB },
            children: [makePara(String(v), { alignment: AlignmentType.CENTER, bold: true, size: 19, spacing: { before: 0, after: 0 } })]
          })
        )
      })
    ];

    const children = [
      makePara(`【${rep.systemName}】AI 操作稽核分析報告（${rep.reportType}）`, { alignment: AlignmentType.CENTER, bold: true, size: 26 }),
      makePara(`稽核區間：${rep.rangeLabel}  ｜  產生時間：${rep.generatedAt}`, { size: 18 }),
      makePara(`執行人員：${rep.operatorName}（${rep.operatorEmail}）  ｜  分析紀錄數：共 ${metrics.totalLogs} 筆（${rep.categoryLabel}）`, { size: 18 }),
      makePara("一、整體風險評級與摘要總結", { bold: true, size: 22, spacing: { before: 140, after: 40 } }),
      makePara(`風險等級：${analysis.riskLevel}`, { bold: true, size: 20 }),
      makePara(analysis.summary, { size: 20 }),
      makePara("二、關鍵指標統計（KPI 摘要）", { bold: true, size: 22, spacing: { before: 140, after: 60 } }),
      new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: kpiRows }),
      makePara("三、異常與可疑行為明細", { bold: true, size: 22, spacing: { before: 140, after: 40 } })
    ];

    if (!analysis.findings || analysis.findings.length === 0) {
      children.push(makePara("本區間查無顯著異常行為。", { size: 20 }));
    } else {
      analysis.findings.forEach((f, idx) => {
        children.push(makePara(`${idx + 1}. [${f.severity || "觀察"}] ${f.target || ""}（${f.time || ""}）`, { bold: true, size: 20 }));
        children.push(makePara(`   異常原因判讀：${f.reason || ""}`, { size: 19 }));
        children.push(makePara(`   建議處置方式：${f.actionSuggestion || ""}`, { size: 19 }));
      });
    }

    children.push(makePara("四、人員與來源裝置軌跡觀察", { bold: true, size: 22, spacing: { before: 140, after: 40 } }));
    (analysis.deviceObservations || []).forEach(obs => {
      children.push(makePara(`• ${obs.actor || ""}：${obs.summary || ""}`, { size: 19 }));
    });

    children.push(makePara("五、建議後續處置清單", { bold: true, size: 22, spacing: { before: 140, after: 40 } }));
    (analysis.recommendations || []).forEach((rec, idx) => {
      children.push(makePara(`${idx + 1}. ${rec}`, { size: 19 }));
    });

    const doc = new Document({
      sections: [{
        properties: { page: { margin: { top: 550, right: 550, bottom: 550, left: 550 } } },
        children
      }]
    });

    const blob = await window.docx.Packer.toBlob(doc);
    const stamp = getTodayStr().replace(/-/g, "");
    const fileName = `工程處值班系統_AI稽核分析報告_${stamp}.docx`;
    saveAs(blob, fileName);

    await writeAuditLog(
      "EXPORT_ADMIN",
      "匯出手動 AI 稽核 Word",
      rep.rangeLabel,
      `下載檔案：${fileName}；風險等級：${analysis.riskLevel}`
    );

    hideLoader();
  } catch (err) {
    hideLoader();
    alert("匯出 AI 稽核 Word 失敗：" + err.message);
  }
}

// ============================================================================
// === [模組 12] 管理員專屬：操作稽核紀錄查詢與 CSV / Word 匯出 ===
// ============================================================================
function initAuditFiltersIfEmpty() {
  const sEl = document.getElementById("audit-start-date");
  const eEl = document.getElementById("audit-end-date");
  if (!sEl.value) sEl.value = getDaysAgoStr(30);
  if (!eEl.value) eEl.value = getTodayStr();
}

function resetAuditFilters() {
  document.getElementById("audit-start-date").value = getDaysAgoStr(30);
  document.getElementById("audit-end-date").value = getTodayStr();
  document.getElementById("audit-category-filter").value = "ALL";
  document.getElementById("audit-keyword").value = "";
  loadAuditLogs();
}

async function loadAuditLogs() {
  if (APP_STATE.userProfile?.role !== "admin") return;

  initAuditFiltersIfEmpty();
  const startDate = document.getElementById("audit-start-date").value;
  const endDate = document.getElementById("audit-end-date").value;
  const category = document.getElementById("audit-category-filter").value;
  const keyword = (document.getElementById("audit-keyword").value || "").trim().toLowerCase();

  showLoader("查詢操作稽核紀錄...");
  try {
    const snap = await db.collection("audit_logs").orderBy("createdAt", "desc").limit(500).get();

    const rows = [];
    snap.forEach(doc => {
      const item = doc.data();
      const dStr = item.logDate || "";
      if (startDate && dStr && dStr < startDate) return;
      if (endDate && dStr && dStr > endDate) return;
      if (category !== "ALL" && item.category !== category) return;

      if (keyword) {
        const hay = `${item.operatorName || ""} ${item.operatorEmail || ""} ${item.targetId || ""} ${item.actionLabel || ""} ${item.detailText || ""} ${item.sourceFingerprint || ""}`.toLowerCase();
        if (!hay.includes(keyword)) return;
      }

      rows.push(item);
    });

    APP_STATE.auditLogsCache = rows;
    renderAuditLogsTable(rows);
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("查詢稽核紀錄失敗：" + err.message);
  }
}

function getCategoryLabel(cat) {
  const map = {
    AUTH: "登入/帳號",
    LOG: "值班日誌",
    SUPERVISOR: "監造回報",
    ROSTER_USER: "班表/人員",
    EXPORT_ADMIN: "匯出/設定"
  };
  return map[cat] || cat || "其他";
}

function renderAuditLogsTable(rows) {
  const tbody = document.getElementById("audit-logs-tbody");
  document.getElementById("audit-count-summary").innerText = `共 ${rows.length} 筆稽核紀錄（最多顯示最新 500 筆）`;
  tbody.innerHTML = "";

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-slate-400">查無符合條件的操作稽核紀錄</td></tr>`;
    return;
  }

  rows.forEach(r => {
    const statusBadge = r.resultStatus && r.resultStatus !== "SUCCESS"
      ? ` <span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800">${escapeHtml(r.resultStatus)}</span>`
      : "";
    const fpText = r.sourceFingerprint ? `<br><span class="font-mono text-[11px] text-slate-400">來源：${escapeHtml(r.sourceFingerprint)}</span>` : "";

    const tr = document.createElement("tr");
    tr.className = "hover:bg-slate-50";
    tr.innerHTML = `
      <td class="p-3 font-mono text-xs whitespace-nowrap">${escapeHtml(r.timestampStr || r.logDate || "")}</td>
      <td class="p-3 font-bold whitespace-nowrap">${escapeHtml(r.operatorName || "")}<br><span class="font-mono text-[11px] font-normal text-slate-500">${escapeHtml(r.operatorEmail || "")}</span></td>
      <td class="p-3 whitespace-nowrap">${escapeHtml(r.operatorDept || "")}</td>
      <td class="p-3 whitespace-nowrap"><span class="px-2 py-0.5 rounded-full text-xs font-bold bg-purple-100 text-purple-800">${escapeHtml(getCategoryLabel(r.category))}</span>${statusBadge}</td>
      <td class="p-3 font-semibold">${escapeHtml(r.actionLabel || "")}<br><span class="font-mono text-xs text-sky-700">${escapeHtml(r.targetId || "")}</span></td>
      <td class="p-3 text-slate-700">${escapeHtml(r.detailText || "")}${fpText}</td>
    `;
    tbody.appendChild(tr);
  });
}

function exportAuditLogsCsv() {
  const rows = APP_STATE.auditLogsCache || [];
  if (rows.length === 0) {
    alert("目前無稽核紀錄可匯出！");
    return;
  }

  const csvEscape = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const headers = ["操作時間", "操作人員", "電子信箱", "科別/單位", "角色", "操作類別", "狀態", "操作動作", "目標對象", "詳細摘要", "來源特徵"];
  const lines = [headers.map(csvEscape).join(",")];

  rows.forEach(r => {
    lines.push([
      r.timestampStr || r.logDate || "",
      r.operatorName || "",
      r.operatorEmail || "",
      r.operatorDept || "",
      r.operatorRole || "",
      getCategoryLabel(r.category),
      r.resultStatus || "SUCCESS",
      r.actionLabel || "",
      r.targetId || "",
      r.detailText || "",
      r.sourceFingerprint || ""
    ].map(csvEscape).join(","));
  });

  const bom = "\uFEFF";
  const blob = new Blob([bom + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const fileName = `工程處值班系統_操作稽核紀錄_${getTodayStr().replace(/-/g, "")}.csv`;
  saveAs(blob, fileName);
  writeAuditLog("EXPORT_ADMIN", "匯出稽核紀錄 CSV", "audit_logs", `匯出 ${rows.length} 筆紀錄至 ${fileName}`);
}

async function exportAuditLogsWord() {
  const rows = APP_STATE.auditLogsCache || [];
  if (rows.length === 0) {
    alert("目前無稽核紀錄可匯出！");
    return;
  }

  showLoader("正在產生稽核紀錄 Word 報表...");
  try {
    const { Document, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, BorderStyle, AlignmentType } = window.docx;
    const thinB = { style: BorderStyle.SINGLE, size: 4, color: "64748B" };

    const makeCell = (txt, bold = false) => new TableCell({
      margins: { top: 45, bottom: 45, left: 60, right: 60 },
      borders: { top: thinB, bottom: thinB, left: thinB, right: thinB },
      children: [new Paragraph({
        spacing: { before: 0, after: 0 },
        children: [new TextRun({ text: String(txt || ""), font: "Microsoft JhengHei", size: 17, bold })]
      })]
    });

    const tableRows = [
      new TableRow({
        children: [
          makeCell("時間", true),
          makeCell("人員", true),
          makeCell("科別", true),
          makeCell("類別", true),
          makeCell("動作/對象", true),
          makeCell("摘要", true)
        ]
      }),
      ...rows.slice(0, 200).map(r => new TableRow({
        children: [
          makeCell(r.timestampStr || r.logDate || ""),
          makeCell(r.operatorName || ""),
          makeCell(r.operatorDept || ""),
          makeCell(getCategoryLabel(r.category)),
          makeCell(`${r.actionLabel || ""} (${r.targetId || ""})`),
          makeCell(`${r.detailText || ""}${r.sourceFingerprint ? ` [${r.sourceFingerprint}]` : ""}`)
        ]
      }))
    ];

    const doc = new Document({
      sections: [{
        properties: { page: { margin: { top: 550, right: 550, bottom: 550, left: 550 } } },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 140 },
            children: [new TextRun({ text: "桃園國際機場公司工程處｜值班日誌系統操作稽核報表", font: "Microsoft JhengHei", size: 26, bold: true })]
          }),
          new Paragraph({
            spacing: { after: 120 },
            children: [new TextRun({ text: `匯出時間：${new Date().toLocaleString("zh-TW")} ｜ 稽核人員：${APP_STATE.userProfile.name} ｜ 筆數：${rows.length} 筆`, font: "Microsoft JhengHei", size: 18 })]
          }),
          new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: tableRows })
        ]
      }]
    });

    const blob = await window.docx.Packer.toBlob(doc);
    const fileName = `工程處值班系統_操作稽核報表_${getTodayStr().replace(/-/g, "")}.docx`;
    saveAs(blob, fileName);
    await writeAuditLog("EXPORT_ADMIN", "匯出稽核紀錄 Word", "audit_logs", `匯出 ${rows.length} 筆紀錄至 ${fileName}`);
    hideLoader();
  } catch (err) {
    hideLoader();
    alert("匯出稽核 Word 失敗：" + err.message);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ============================================================================
// === [模組 13] 桃園機場即時氣象（METAR 實測 ＋ Open-Meteo 雙軌）與每 5 分鐘刷新 ===
// ============================================================================
const RCTP_LAT = 25.0777;
const RCTP_LON = 121.2328;
const WEATHER_REFRESH_MS = 5 * 60 * 1000; // 每 5 分鐘自動刷新，縮短 METAR 發布後等待時間
const STORAGE_KEY_WEATHER_EXPANDED = "tya_duty_weather_expanded_v1";

function windDegToCardinal8(deg) {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const norm = ((Number(deg) % 360) + 360) % 360;
  return dirs[Math.round(norm / 45) % 8];
}

function windDegToChineseName(deg) {
  const names = ["北風", "東北風", "東風", "東南風", "南風", "西南風", "西風", "西北風"];
  const norm = ((Number(deg) % 360) + 360) % 360;
  return names[Math.round(norm / 45) % 8];
}

function computeTrendWindDeg(hourly, fallbackDeg) {
  const times = Array.isArray(hourly?.time) ? hourly.time : [];
  const dirs = Array.isArray(hourly?.wind_direction_10m) ? hourly.wind_direction_10m : [];
  if (!times.length || !dirs.length) return fallbackDeg;

  const now = new Date();
  const curHourStartMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), 0, 0).getTime();
  let startIdx = times.findIndex(tStr => new Date(tStr).getTime() >= curHourStartMs);
  if (startIdx < 0) startIdx = 0;

  const samples = [];
  if (fallbackDeg !== null && fallbackDeg !== undefined && !Number.isNaN(Number(fallbackDeg))) {
    samples.push(Number(fallbackDeg));
    samples.push(Number(fallbackDeg));
  }
  for (let i = startIdx; i < Math.min(dirs.length, startIdx + 2); i++) {
    if (dirs[i] !== undefined && dirs[i] !== null && !Number.isNaN(Number(dirs[i]))) {
      samples.push(Number(dirs[i]));
    }
  }
  if (!samples.length) return fallbackDeg;

  let sumSin = 0;
  let sumCos = 0;
  samples.forEach(d => {
    const rad = (d * Math.PI) / 180;
    sumSin += Math.sin(rad);
    sumCos += Math.cos(rad);
  });
  const avgDeg = (Math.atan2(sumSin, sumCos) * 180) / Math.PI;
  return ((avgDeg % 360) + 360) % 360;
}

function resolveRunwayDirectionInfo(trendDeg, windKt, curTempC) {
  const overrideMode = APP_STATE.runwayOverride || "auto";
  if (
    overrideMode === "05端起降" ||
    overrideMode === "23端起降" ||
    overrideMode === "05端" ||
    overrideMode === "23端" ||
    overrideMode === "05方向" ||
    overrideMode === "23方向"
  ) {
    const is05 = (
      overrideMode === "05端起降" ||
      overrideMode === "05端" ||
      overrideMode === "05方向"
    );
    const normalizedManual = is05 ? "05端起降" : "23端起降";
    return {
      runwayText: normalizedManual,
      badgeText: `塔台指定：${normalizedManual}`,
      isManual: true
    };
  }

  const speedKt = (windKt !== null && windKt !== undefined && !Number.isNaN(Number(windKt)))
    ? Number(windKt)
    : null;
  const norm = ((Number(trendDeg ?? 0) % 360) + 360) % 360;

  // 依桃園機場全區配置圖與逆風起降邏輯：
  // 05端起降（西南側跑道頭起降，航機朝約 050° 方向操作）：風由偏東北/北吹來（接近 050°）時，逆風分量較大
  // 23端起降（東北側跑道頭起降，航機朝約 230° 方向操作）：風由偏西南/南吹來（接近 230°）時，逆風分量較大
  const rad05 = ((norm - 50) * Math.PI) / 180;
  const rad23 = ((norm - 230) * Math.PI) / 180;
  const headwind05 = Math.cos(rad05);
  const headwind23 = Math.cos(rad23);

  const inferred = headwind05 >= headwind23 ? "05端起降" : "23端起降";
  const isLightWind = speedKt !== null && speedKt <= 5;

  if (isLightWind) {
    return {
      runwayText: inferred,
      badgeText: `微風逆風推估：${inferred}（以塔台為準）`,
      isManual: false
    };
  }

  return {
    runwayText: inferred,
    badgeText: `逆風推估${inferred}`,
    isManual: false
  };
}

function setRunwayDirectionOverride(mode) {
  APP_STATE.runwayOverride = mode;
  const map = {
    auto: "btn-runway-auto",
    "05端起降": "btn-runway-05",
    "23端起降": "btn-runway-23"
  };

  Object.entries(map).forEach(([k, id]) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    if (k === mode) {
      btn.className = k === "auto"
        ? "px-2 py-1 rounded-md bg-emerald-600 text-white transition"
        : "px-2 py-1 rounded-md bg-amber-500 text-slate-950 transition";
    } else {
      btn.className = "px-2 py-1 rounded-md text-slate-300 hover:text-white transition";
    }
  });

  if (APP_STATE.weatherData) {
    renderAirportWeatherUI(APP_STATE.weatherData);
    if (APP_STATE.latestChecklist2Text && APP_STATE.currentLogData) {
      const list = APP_STATE.currentLogData.checklist || [];
      list.forEach((item, idx) => {
        const isItem2 = item.id === "chk_2" || (item.label || "").includes("航機起降方向");
        if (isItem2) {
          item.note = APP_STATE.latestChecklist2Text;
          const inputEl = document.getElementById(`chk-note-input-${idx}`);
          if (inputEl) inputEl.value = APP_STATE.latestChecklist2Text;
        }
      });
      updateWordPageEstimate();
    }
  }
}

function decodeWmoWeatherCode(code) {
  const c = Number(code);
  if (c === 0) return { label: "晴", icon: "fa-sun" };
  if (c === 1) return { label: "晴時多雲", icon: "fa-cloud-sun" };
  if (c === 2) return { label: "多雲", icon: "fa-cloud-sun" };
  if (c === 3) return { label: "陰", icon: "fa-cloud" };
  if (c === 45 || c === 48) return { label: "霧", icon: "fa-smog" };
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return { label: "雨", icon: "fa-cloud-rain" };
  if (c >= 71 && c <= 77) return { label: "雪", icon: "fa-snowflake" };
  if (c >= 95) return { label: "雷雨", icon: "fa-cloud-bolt" };
  return { label: "多雲", icon: "fa-cloud-sun" };
}

function parseRctpMetarRaw(rawStr) {
  const raw = String(rawStr || "").trim();
  if (!raw) return null;

  let windDeg = null;
  let windDirText = "";
  let windKt = null;
  let gustKt = null;
  const windMatch = raw.match(/\b(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?KT\b/);
  if (windMatch) {
    if (windMatch[1] === "VRB") {
      windDirText = "不定風";
    } else {
      windDeg = Number(windMatch[1]);
      windDirText = `${String(windDeg).padStart(3, "0")}°（${windDegToChineseName(windDeg)}）`;
    }
    windKt = Number(windMatch[2]);
    gustKt = windMatch[3] ? Number(windMatch[3]) : null;
  }

  let visCode = "";
  let visText = "";
  let checklistVisText = "";
  const rvrMatch = raw.match(/\bR\d{2}[LRC]?\/([MP]?\d{4})/);
  const visMatch = raw.match(/\b(\d{4}|CAVOK)\b/);

  if (rvrMatch) {
    const rvrVal = rvrMatch[1].replace(/^[MP]/, "");
    visCode = `RVR ${rvrMatch[1]}m`;
    visText = `RVR ${Number(rvrVal)}公尺`;
    checklistVisText = `RVR ${Number(rvrVal)}m`;
  } else if (visMatch) {
    visCode = visMatch[1];
    if (visCode === "9999" || visCode === "CAVOK") {
      visText = "9999（10公里以上）";
      checklistVisText = "RVR>8000";
    } else {
      const meters = Number(visCode);
      visText = `${visCode}（${meters}公尺）`;
      checklistVisText = meters >= 8000 ? "RVR>8000" : `能見度${meters}m`;
    }
  }

  let skyCondition = "";
  let skyIcon = "fa-cloud-sun";
  if (/\b(TS|VCTS)\b/.test(raw)) {
    skyCondition = "雷雨";
    skyIcon = "fa-cloud-bolt";
  } else if (/\b(-?RA|\+RA|SHRA|DZ|VCSH)\b/.test(raw)) {
    skyCondition = "雨";
    skyIcon = "fa-cloud-rain";
  } else if (/\b(FG|BR|HZ)\b/.test(raw)) {
    skyCondition = "霧";
    skyIcon = "fa-smog";
  } else if (/\bOVC\d{3}\b/.test(raw)) {
    skyCondition = "陰";
    skyIcon = "fa-cloud";
  } else if (/\bBKN\d{3}\b/.test(raw)) {
    skyCondition = "多雲";
    skyIcon = "fa-cloud-sun";
  } else if (/\b(FEW|SCT)\d{3}\b/.test(raw)) {
    skyCondition = "晴時多雲";
    skyIcon = "fa-cloud-sun";
  } else if (/\b(CAVOK|SKC|NSC|CLR)\b/.test(raw)) {
    skyCondition = "晴";
    skyIcon = "fa-sun";
  }

  return {
    raw,
    windDeg,
    windDirText,
    windKt,
    gustKt,
    visCode,
    visText,
    checklistVisText,
    skyCondition,
    skyIcon
  };
}

async function fetchRctpMetarData() {
  const endpoints = [
    "https://aviationweather.gov/api/data/metar?ids=RCTP&format=json",
    "https://tgftp.nws.noaa.gov/data/observations/metar/stations/RCTP.TXT"
  ];

  for (const url of endpoints) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      if (url.includes("format=json")) {
        const arr = await res.json();
        const rawOb = Array.isArray(arr) && arr[0]?.rawOb ? arr[0].rawOb : "";
        if (rawOb) return parseRctpMetarRaw(rawOb);
      } else {
        const txt = await res.text();
        const lines = txt.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        const metarLine = lines.find(l => l.includes("RCTP"));
        if (metarLine) return parseRctpMetarRaw(metarLine);
      }
    } catch (_) {}
  }
  return null;
}

function getInitialWeatherExpandedState() {
  const saved = localStorage.getItem(STORAGE_KEY_WEATHER_EXPANDED);
  if (saved === "true") return true;
  if (saved === "false") return false;
  return window.innerWidth >= 1024;
}

function applyWeatherPanelCollapseUI(isExpanded) {
  APP_STATE.weatherExpanded = !!isExpanded;
  const panel = document.getElementById("weather-hourly-panel");
  const icon = document.getElementById("weather-toggle-icon");
  const label = document.getElementById("weather-toggle-label");
  if (!panel) return;

  if (APP_STATE.weatherExpanded) {
    panel.classList.remove("hidden");
    if (icon) icon.style.transform = "rotate(180deg)";
    if (label) label.innerText = "收合";
  } else {
    panel.classList.add("hidden");
    if (icon) icon.style.transform = "rotate(0deg)";
    if (label) label.innerText = "展開";
  }
}

function toggleWeatherHourlyPanel() {
  const nextState = !APP_STATE.weatherExpanded;
  localStorage.setItem(STORAGE_KEY_WEATHER_EXPANDED, String(nextState));
  applyWeatherPanelCollapseUI(nextState);
}

function startAirportWeatherAutoRefresh() {
  const bar = document.getElementById("airport-weather-bar");
  if (!bar) return;
  bar.classList.remove("hidden");

  applyWeatherPanelCollapseUI(getInitialWeatherExpandedState());

  if (APP_STATE.weatherTimerId) {
    clearInterval(APP_STATE.weatherTimerId);
    APP_STATE.weatherTimerId = null;
  }

  fetchAirportWeather(false);
  APP_STATE.weatherTimerId = setInterval(() => {
    fetchAirportWeather(false);
  }, WEATHER_REFRESH_MS);
}

function stopAirportWeatherAutoRefresh() {
  if (APP_STATE.weatherTimerId) {
    clearInterval(APP_STATE.weatherTimerId);
    APP_STATE.weatherTimerId = null;
  }
  const bar = document.getElementById("airport-weather-bar");
  if (bar) bar.classList.add("hidden");
}

function applyLatestWeatherToChecklist2(idx) {
  if (!APP_STATE.latestChecklist2Text) {
    alert("尚未取得最新桃園機場氣象資料，請稍候或點擊氣象列右側重新整理按鈕！");
    return;
  }
  if (!APP_STATE.currentLogData || !Array.isArray(APP_STATE.currentLogData.checklist)) return;

  APP_STATE.currentLogData.checklist[idx].note = APP_STATE.latestChecklist2Text;
  const inputEl = document.getElementById(`chk-note-input-${idx}`);
  if (inputEl) inputEl.value = APP_STATE.latestChecklist2Text;
  updateWordPageEstimate();
}

function syncAutoWeatherToCurrentChecklist2() {
  if (!APP_STATE.latestChecklist2Text || !APP_STATE.currentLogData) return;
  const list = APP_STATE.currentLogData.checklist || [];
  list.forEach((item, idx) => {
    const isItem2 = item.id === "chk_2" || (item.label || "").includes("航機起降方向");
    if (isItem2 && (!item.note || !item.note.trim())) {
      item.note = APP_STATE.latestChecklist2Text;
      const inputEl = document.getElementById(`chk-note-input-${idx}`);
      if (inputEl) inputEl.value = APP_STATE.latestChecklist2Text;
    }
  });
}

async function fetchAirportWeather(isManual = false) {
  const icon = document.getElementById("btn-weather-refresh-icon");
  if (icon) icon.classList.add("fa-spin");

  try {
    const openMeteoUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${RCTP_LAT}&longitude=${RCTP_LON}` +
      `&current=temperature_2m,precipitation_probability,wind_speed_10m,wind_direction_10m,weather_code` +
      `&hourly=temperature_2m,precipitation_probability,wind_speed_10m,wind_direction_10m,weather_code` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
      `&wind_speed_unit=kmh&timezone=Asia%2FTaipei&forecast_days=2`;

    const [omRes, metarObj] = await Promise.all([
      fetch(openMeteoUrl),
      fetchRctpMetarData()
    ]);

    if (!omRes.ok) throw new Error(`HTTP ${omRes.status}`);
    const omData = await omRes.json();

    APP_STATE.weatherData = {
      raw: omData,
      metar: metarObj,
      fetchedAt: new Date()
    };
    renderAirportWeatherUI(APP_STATE.weatherData);
    syncAutoWeatherToCurrentChecklist2();
  } catch (err) {
    console.warn("讀取桃園機場氣象失敗:", err);
    if (isManual) {
      alert("無法更新桃園機場氣象資料：" + err.message);
    }
    const metaEl = document.getElementById("weather-refresh-meta");
    if (metaEl) {
      metaEl.innerText = `氣象更新暫時失敗（${new Date().toLocaleTimeString("zh-TW", { hour12: false })}），將於 5 分鐘後自動重試`;
    }
  } finally {
    if (icon) {
      setTimeout(() => icon.classList.remove("fa-spin"), 350);
    }
  }
}

function renderAirportWeatherUI(stateObj) {
  const data = stateObj?.raw;
  if (!data) return;

  const cur = data.current || {};
  const hourly = data.hourly || {};
  const daily = data.daily || {};
  const metar = stateObj.metar || null;

  const omWindDeg = Number(cur.wind_direction_10m ?? 0);
  const baseWindDeg = (metar && metar.windDeg !== null) ? metar.windDeg : omWindDeg;
  const trendWindDeg = computeTrendWindDeg(hourly, baseWindDeg);
  const windZh = windDegToChineseName(baseWindDeg);
  const wmoInfo = decodeWmoWeatherCode(cur.weather_code);

  const skyText = (metar && metar.skyCondition) ? metar.skyCondition : wmoInfo.label;
  const skyIconCls = (metar && metar.skyIcon) ? metar.skyIcon : wmoInfo.icon;

  const maxTemp = daily.temperature_2m_max?.[0] !== undefined ? Math.round(daily.temperature_2m_max[0]) : "--";
  const minTemp = daily.temperature_2m_min?.[0] !== undefined ? Math.round(daily.temperature_2m_min[0]) : "--";
  const curPrecip = cur.precipitation_probability ?? daily.precipitation_probability_max?.[0] ?? "--";

  const windKtVal = (metar && metar.windKt !== null)
    ? metar.windKt
    : Math.round(Number(cur.wind_speed_10m ?? 0) / 1.852);

  const runwayInfo = resolveRunwayDirectionInfo(trendWindDeg, windKtVal, cur.temperature_2m);
  const visForChecklist = (metar && metar.checklistVisText) ? metar.checklistVisText : "RVR>8000";
  const shortSkyForChecklist = skyText.startsWith("晴") ? "晴" : skyText;
  APP_STATE.latestChecklist2Text = `${runwayInfo.runwayText}、${visForChecklist}、${shortSkyForChecklist}、${windZh}`;

  const mainIconEl = document.getElementById("weather-main-icon");
  if (mainIconEl) {
    mainIconEl.className = `fa-solid ${skyIconCls} text-sm`;
  }

  const skyEl = document.getElementById("weather-sky-condition");
  if (skyEl) skyEl.innerText = skyText;

  const dirEl = document.getElementById("weather-wind-dir-zh");
  if (dirEl) {
    dirEl.innerText = (metar && metar.windDeg !== null)
      ? `${String(metar.windDeg).padStart(3, "0")}°（${windZh}）`
      : windZh;
  }

  const rangeEl = document.getElementById("weather-temp-range");
  if (rangeEl) rangeEl.innerText = `高: ${maxTemp}° 低: ${minTemp}°`;

  const precipEl = document.getElementById("weather-precip-summary");
  if (precipEl) precipEl.innerText = `降雨機率: ${curPrecip}%`;

  const metarEl = document.getElementById("weather-metar-summary");
  if (metarEl) {
    if (metar) {
      const ktPart = metar.windKt !== null
        ? `${metar.windKt} KT（約 ${Math.round(metar.windKt * 1.852)} km/h）`
        : "";
      const visPart = metar.visText ? `能見度 ${metar.visText}` : "";
      metarEl.innerText = `${runwayInfo.badgeText} ｜ 風速 ${ktPart} ｜ ${visPart}`;
      metarEl.title = metar.raw;
    } else {
      metarEl.innerText = `${runwayInfo.badgeText} ｜ ${visForChecklist} ｜ 天候 ${skyText} ｜ ${windZh}`;
    }
  }

  const metaEl = document.getElementById("weather-refresh-meta");
  const stampStr = (stateObj.fetchedAt || new Date()).toLocaleTimeString("zh-TW", { hour12: false });
  if (metaEl) {
    metaEl.innerText = `每 5 分鐘自動刷新｜最後更新：${stampStr}`;
  }

  const times = Array.isArray(hourly.time) ? hourly.time : [];
  const now = new Date();
  const curHourStartMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), 0, 0).getTime();

  let startIdx = times.findIndex(tStr => new Date(tStr).getTime() >= curHourStartMs);
  if (startIdx < 0) startIdx = 0;

  const slots = [];
  for (let i = startIdx; i < Math.min(times.length, startIdx + 8); i++) {
    const dt = new Date(times[i]);
    const h = dt.getHours();
    const period = h < 12 ? "上午" : "下午";
    const h12 = h % 12 === 0 ? 12 : h % 12;
    const hourLabel = `${period}${h12}時`;

    const wDeg = Number(hourly.wind_direction_10m?.[i] ?? 0);
    const wZh = windDegToChineseName(wDeg);
    const wSpeedKmh = Math.round(Number(hourly.wind_speed_10m?.[i] ?? 0));
    const wSpeedKt = Math.round(wSpeedKmh / 1.852);
    const tempVal = Math.round(Number(hourly.temperature_2m?.[i] ?? 0));
    const precipVal = Math.round(Number(hourly.precipitation_probability?.[i] ?? 0));
    const slotSky = decodeWmoWeatherCode(hourly.weather_code?.[i]);

    const arrowRotateDeg = (wDeg + 180) % 360;

    slots.push({
      hourLabel,
      wZh,
      arrowRotateDeg,
      tempText: `${tempVal}°C`,
      precipText: `雨${precipVal}%`,
      skyText: slotSky.label,
      windText: `${wSpeedKt}KT/${wSpeedKmh}km/h`
    });
  }

  const grid = document.getElementById("weather-hourly-grid");
  if (!grid) return;

  if (slots.length === 0) {
    grid.innerHTML = `<div class="text-xs text-slate-400 col-span-8 text-center py-1.5">暫無逐時預報資料</div>`;
    return;
  }

  grid.innerHTML = slots.map(s => `
    <div class="bg-slate-800/80 border border-slate-700/80 rounded-lg px-2 py-1.5 flex flex-col items-center justify-center gap-1 text-center">
      <div class="flex items-center justify-center gap-1">
        <span class="text-[11px] font-bold text-slate-200">${escapeHtml(s.hourLabel)}</span>
        <span class="w-4 h-4 rounded-full bg-sky-400/20 border border-sky-400/40 inline-flex items-center justify-center text-sky-300" title="風向 ${escapeHtml(s.wZh)}">
          <i class="fa-solid fa-location-arrow text-[9px] transition-transform duration-300" style="transform: rotate(${s.arrowRotateDeg - 45}deg);"></i>
        </span>
        <span class="text-[11px] font-extrabold text-sky-300">${escapeHtml(s.wZh)}</span>
      </div>
      <div class="text-[11px] font-bold text-amber-300 font-mono leading-tight">
        ${escapeHtml(s.tempText)} · ${escapeHtml(s.precipText)} · ${escapeHtml(s.skyText)}
      </div>
      <div class="text-[10px] font-semibold text-slate-200 font-mono leading-tight">
        風速 ${escapeHtml(s.windText)}
      </div>
    </div>
  `).join("");
}
