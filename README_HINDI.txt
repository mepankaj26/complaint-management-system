ONLINE COMPLAINT MANAGEMENT SYSTEM - SIMPLE GUIDE
=================================================

1) IS PROJECT MEIN KYA HAI?
- public/index.html : page ka structure (headings, form, buttons)
- public/style.css : colours, spacing aur design
- public/app.js : browser ke buttons aur forms ka JavaScript
- server.js : server, admin login aur API routes
- database.js : SQLite database aur tables
- .env : secret password aur server settings (ise kisi ko share NA karein)

2) COMPUTER PAR KAISE CHALAYEIN?
A. Node.js 20 ya usse naya version install karein.
B. Is project folder ko VS Code mein open karein.
C. Terminal mein ye command chalayein:
   npm install
D. .env.example ki copy banayein aur uska naam .env rakhein.
E. .env file mein:
   ADMIN_PASSWORD = apna strong password (kam se kam 14 characters)
   SESSION_SECRET = 32+ characters ka random secret
   NODE_ENV = development
   PORT = 3000
F. Terminal mein chalayein:
   npm start
G. Browser mein kholein:
   http://localhost:3000

3) ADMIN PASSWORD KAHAN SET HOGA?
.env file mein ADMIN_PASSWORD ke saamne.
Ye file server par hi rahegi. public folder mein nahi hai.
Password ko app.js ya index.html mein mat likhna.
.env ko GitHub par upload mat karna. .gitignore ise rokta hai.

4) PUBLIC INTERNET PAR KAISE DALEIN?
- Node.js app hosting choose karein jo persistent disk support karti ho.
- Project ko private GitHub repository mein upload karein.
- Hosting par repository connect karein.
- Build command: npm install
- Start command: npm start
- Hosting ke Environment Variables section mein ADMIN_PASSWORD,
  SESSION_SECRET, NODE_ENV=production, DATABASE_FILE set karein.
- SQLite database ke liye persistent disk attach karein aur DATABASE_FILE
  ko us disk ke path par set karein, jaise /var/data/complaints.db.
- HTTPS enable rakhein. Public hosting par .env file upload na karein.

IMPORTANT:
SQLite file ko temporary hosting storage par mat rakhein. Restart/deploy ke
baad data delete ho sakta hai. Persistent disk ya managed database zaroori hai.

5) CODE KO KAISE PADHEIN?
Pehle public/index.html dekhein. Phir public/style.css. Uske baad
public/app.js. Server samajhne ke liye server.js dekhein. Database ke liye
database.js dekhein.

6) SECURITY NOTE
- Password browser ke code mein nahi hai; server par check hota hai.
- Password bcrypt hash se verify hota hai.
- Admin session HttpOnly cookie use karta hai aur session SQLite file mein save hota hai.
- Login attempts par rate limit hai.
- Form changes ke liye CSRF token check hota hai.
- Production mein HTTPS zaroor use karein.
- Hosting par admin password aur session secret environment variables mein set karein.

Is starter project mein email notifications, password reset, backups aur
multiple admin accounts abhi add nahi kiye gaye hain. Public launch se pehle
backup aur monitoring ka plan banayein.
