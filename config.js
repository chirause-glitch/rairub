// ตั้งค่าตรงนี้ไฟล์เดียว (ดู SETUP.md)
window.APP_CONFIG = {
  // OAuth Client ID จาก Google Cloud Console (ประเภท Web application)
  GOOGLE_CLIENT_ID: '877107129185-b02ubt84hkihb40df9emsfrnmcripb9i.apps.googleusercontent.com',
  // ชื่อไฟล์ Google Sheet ที่แอปจะสร้างใน Drive ของผู้ใช้
  SHEET_NAME: 'รายรับรายจ่าย',
  // API key สำหรับหน้าต่างเลือกไฟล์ของ Google (Google Picker) ใช้ตอนเข้าร่วมกระเป๋าส่วนกลาง
  GOOGLE_API_KEY: 'AIzaSyBILhDSBGy9kcubim2o5KKM_T_Ojq74Prw',
  // หมายเลขโปรเจกต์ Google Cloud (ตัวเลขหน้าสุดของ Client ID)
  GOOGLE_APP_ID: '877107129185',
  // ลิงก์ฟอร์มรับฟีดแบ็ก (เช่น Google Form) ถ้าเว้นว่าง ปุ่มส่งฟีดแบ็กจะไม่แสดง
  // ใส่ {v} ในลิงก์ได้ แอปจะแทนด้วยเลขเวอร์ชันและรุ่นเครื่องให้
  FEEDBACK_URL: ''
};
