// ============================================================================
// === [獨立設定檔] config.js ===
// 功能說明：獨立存放 Firebase 金鑰、Google Apps Script 後端網址、Gemini API Key
//          與系統預設常數。未來更新 app.js 時無需動到此檔案。
// ============================================================================
const CONFIG = {
  // 1. Firebase 專案設定
  FIREBASE: {
    apiKey: "AIzaSyCprY95JqGOjn_8Q0-mK7zgYmsKnY10VmU",
    authDomain: "eng-duty-report.firebaseapp.com",
    projectId: "eng-duty-report",
    storageBucket: "eng-duty-report.firebasestorage.app",
    messagingSenderId: "651208612855",
    appId: "1:651208612855:web:dca84060dfc6a9fa76acf2"
  },

  // 2. Google Apps Script (GAS) Web App 部署網址（負責 2FA 寄信與 Word 附件寄送）
  GAS_WEB_APP_URL: "https://script.google.com/macros/s/AKfycbyDUACylCcrm7ekrI9VSO04vxO5Qm1W4zN70ySv5uslhTRF85E_OM5Uas5eZmYZdmA/exec",

  // 3. Gemini API Key（供「臨時通報事件 AI 圖片辨識匯入」使用，可至 Google AI Studio 免費申請）
  GEMINI_API_KEY: "AQ.Ab8RN6KwNSU3gzCMzC1UxIGgGbesY0fzixo9Eqjimn-D_z2nFA",

  // 4. 內部員工信箱網域限制
  COMPANY_EMAIL_DOMAIN: "@taoyuan-airport.com",

  // 5. 歷史資料保留建議天數
  RETENTION_DAYS: 30,

  // 6. 圓圈數字字元表（① ~ ⑳）
  CIRCLE_NUMBERS: ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫", "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳"],

  // 7. 預設常用通報單位（管理員可於後台動態增刪覆寫）
  DEFAULT_REPORT_UNITS: ["航務處", "OCC", "T2 OCC", "維護處", "防災中心", "資通處", "燈光值班"],

  // 8. 接班例行檢核預設題目（支援後續動態增刪修改並延續）
  DEFAULT_CHECKLIST: [
    { id: "chk_1", label: "確認前一班未完成工項有無重大影響營運或營運受限，後續規劃安排及預計完成期限", hasNote: true, placeholder: "補充說明（選填）" },
    { id: "chk_2", label: "確認航機起降方向、能見度、天候及風向", hasNote: true, placeholder: "例：05L、RVR>8000、晴" },
    { id: "chk_3", label: "值班人員需確認燈光監控系統(含控制權)、電力系統及燈具設施之運轉狀況", hasNote: true, placeholder: "例：TAG Server2(Master)、電力雙迴路供電正常" },
    { id: "chk_4", label: "確認燈光及土木配合飛航公告(NOTAM)遮蔽及阻絕區域及時間(以網站發布公告為準)", hasNote: true, placeholder: "補充說明（選填）" },
    { id: "chk_5", label: "確認當班各燈光及土木廠商已完成每日工具箱會議及危害告知", hasNote: false },
    { id: "chk_6", label: "確認前一班重要交接事項(含鑰匙)及未完成事項：", hasNote: false }
  ],

  // 9. 預設鑰匙點交清單（支援後續動態增刪修改並延續）
  DEFAULT_KEYS: [
    { id: "k1", name: "①外燈區*2隻", status: "OK" },
    { id: "k2", name: "②05R APP鐵門*1隻", status: "OK" },
    { id: "k3", name: "③舊變電站*1串(共3隻)", status: "OK" },
    { id: "k4", name: "④D5庫房*1隻", status: "OK" },
    { id: "k5", name: "⑤新變電站*1串(共7隻)", status: "OK" },
    { id: "k6", name: "⑥監控室內鑰匙櫃*1隻", status: "OK" },
    { id: "k7", name: "⑧變電站電腦室*1串(電腦室*4隻+機櫃*1隻)", status: "OK" },
    { id: "k8", name: "⑨訓練教室*1隻", status: "OK" },
    { id: "k9", name: "⑩訓練教室交誼廳*1隻", status: "OK" }
  ],

  // 10. 預設常駐重要交接事項（支援簡易富文本 HTML 排版與黃底高亮）
  DEFAULT_HANDOVER_HTML:
    "<div>北登如設影響旅客及營運的事件，應請駐T3北登維護商第1時間暫處理(除非技術上無法處理)</div>" +
    "<div>T3防災中心，新成立電話 03-3061840~3061844，共5支號碼皆可聯繫。</div>" +
    "<div>電車停用巡迴巴士(巡巴)問題可聯繫廠商經理吳先生0931585205。</div>" +
    "<div>有關與航警聯合巡檢作業：每日上午09：15L 航警會主動聯繫DC，並由DC帶領航警前往T3現場，若航警因勤務調整時間或出勤分隊，或有特殊情況，會主動連絡值班席協處。(03 3983516)</div>",

  // 11. 預設當班巡檢紀錄標題括號說明
  DEFAULT_PATROL_SUBTITLE: "(依實作記錄，建議至少加入跑道聯合巡場作巡檢，非每個時段都必須巡檢)"
};
