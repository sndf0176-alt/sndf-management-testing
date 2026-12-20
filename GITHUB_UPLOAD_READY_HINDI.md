# SNDF Management — GitHub Upload Guide

## GitHub पर सही तरीके से अपलोड
1. इस पूरे folder की सभी files और folders को repository के ROOT में रखें।
2. `package.json` और `server.js` सीधे root में होने चाहिए; इनके अंदर कोई अतिरिक्त project folder नहीं होना चाहिए।
3. `node_modules`, `.env`, `data/` और database files GitHub पर upload न करें। `.gitignore` इन्हें रोकता है।
4. सभी files upload करने के बाद commit करें और Railway में नया deployment होने दें।

## Railway सेटिंग
- Build command: `npm install`
- Start command: `npm start`
- Root directory: repository root (खाली या `.`)
- `ADMIN_PASSWORD`: पहली बार database initialize होने पर कम-से-कम 12 characters का निजी password।
- `AUTH_TOKEN_SECRET`: कम-से-कम 32 characters का निजी, स्थायी random secret। इसे बाद में बदलने पर पहले से जारी login tokens अमान्य हो जाएंगे।
- SQLite database और auth secret बचाने के लिए Railway Volume attach करें; Mount Path `/app/data` रखें।
- एक ही Railway replica रखें क्योंकि SQLite database एक persistent volume पर चल रहा है।

## Deploy के बाद जाँच
1. `/api/health` खोलकर server health जाँचें।
2. `/api/deployment` खोलें; Volume जुड़ा हो तो storage `railway-volume` दिखना चाहिए।
3. Browser में पुराने site data/cache से बचने के लिए logout करें, फिर Ctrl+Shift+R दबाकर login करें।
4. Location Management में जाकर Saved Locations load करें और एक test location save करें।

## सुरक्षा
- `.env` या कोई password/token GitHub में commit न करें।
- असली deployment के लिए अलग मजबूत passwords और secret रखें।
- `AUTH_TOKEN_SECRET` को public chat या source code में न लिखें।
