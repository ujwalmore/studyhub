// Launch catalog mirrored from the live StudyHub space (checked 2026-12-19).
// DSA is seeded at the recommended ₹49 — it showed ₹1 (likely test price) in
// the space; owner to confirm before launch. See README launch checklist.
export const seedProducts = [
  { id:'dsa', slug:'data-structures-algorithms', title:'Data Structures & Algorithms', board:'MSBTE', department:'Computer Engineering', semester:3, type:'Notes', price:49, original_price:99, rating:4.9, sales:1240, emoji:'🌳', gradient:'from-pink-400 via-violet-500 to-blue-500', description:'Complete DSA notes for MSBTE Computer Engineering, Sem 3 — trees, linked lists, sorting, searching with diagrams and exam answers.' },
  { id:'os', slug:'operating-system-imp', title:'Operating System IMP Questions', board:'MSBTE', department:'Computer Engineering', semester:5, type:'IMP Questions', price:29, original_price:79, rating:4.8, sales:860, emoji:'💻', gradient:'from-violet-500 via-purple-500 to-pink-500', description:'Most important Operating System exam questions with model answers, MSBTE Sem 5.' },
  { id:'webdev', slug:'web-development-mini-project', title:'Web Development Mini Project', board:'MSBTE', department:'Computer Engineering', semester:5, type:'Mini Project', price:149, original_price:399, rating:5.0, sales:430, emoji:'🛒', gradient:'from-blue-400 via-violet-500 to-pink-500', description:'E-commerce web mini project with source code and report, MSBTE Sem 5.' },
  { id:'dbms', slug:'dbms-notes', title:'Database Management Systems', board:'DBATU', department:'Computer Science', semester:4, type:'Notes', price:59, original_price:129, rating:4.9, sales:980, emoji:'🗄️', gradient:'from-sky-400 via-blue-500 to-violet-600', description:'Complete DBMS notes for DBATU Sem 4 — ER models, SQL, normalisation, transactions.' },
  { id:'cn', slug:'computer-networks-imp', title:'Computer Networks IMP', board:'MSBTE', department:'Information Technology', semester:4, type:'IMP Questions', price:29, original_price:79, rating:4.7, sales:640, emoji:'🌐', gradient:'from-pink-400 via-rose-400 to-violet-500', description:'Computer Networks important questions with answers, MSBTE IT Sem 4.' },
  { id:'python', slug:'python-micro-project', title:'Python Micro Project', board:'DBATU', department:'Information Technology', semester:3, type:'Micro Project', price:99, original_price:249, rating:4.9, sales:520, emoji:'🐍', gradient:'from-emerald-400 via-teal-500 to-blue-500', description:'Python micro project with source code and report, DBATU IT Sem 3.' },
  { id:'maths', slug:'engineering-mathematics-iii', title:'Engineering Mathematics III', board:'MSBTE', department:'Computer Engineering', semester:3, type:'Notes', price:39, original_price:99, rating:4.8, sales:1100, emoji:'📐', gradient:'from-amber-400 via-pink-500 to-violet-600', description:'Engineering Mathematics III notes with solved problems, MSBTE Sem 3.' },
  { id:'java', slug:'java-programming-notes', title:'Java Programming Notes', board:'MSBTE', department:'Computer Engineering', semester:4, type:'Notes', price:49, original_price:119, rating:4.9, sales:1320, emoji:'☕', gradient:'from-orange-400 via-pink-500 to-violet-600', description:'Complete Java Programming notes — OOP, collections, JDBC — MSBTE Sem 4.' },
];

export const seedBundles = [
  { id:'b3', title:'Sem 3 Complete Bundle (6 subjects)', semester:3, price:279, original_price:399, emoji:'🎒', gradient:'from-pink-400 via-violet-500 to-blue-500' },
  { id:'b5', title:'Sem 5 Complete Bundle (5 subjects)', semester:5, price:244, original_price:349, emoji:'🚀', gradient:'from-violet-500 via-purple-500 to-blue-500' },
  { id:'b4', title:'Sem 4 Complete Bundle (7 subjects)', semester:4, price:349, original_price:499, emoji:'🏆', gradient:'from-blue-400 via-violet-500 to-pink-500' },
];

// No counts here: headings always use live Supabase counts (resCounts state).
export const resourceSections = [
  { key:'pyq', title:'PYQ Papers', emoji:'📝', blurb:'Previous year question papers — DBATU & MSBTE, year and session wise.' },
  { key:'notes', title:'Study Notes', emoji:'📚', blurb:'Unit-wise notes and lab manuals, semester and subject wise.' },
  { key:'micro', title:'Micro Projects', emoji:'🔧', blurb:'Micro project files, reports and source code.' },
];

export const driveFolders = [
  { key:'dbatu-1', label:'DBATU Question Papers 1', id:'1CPd_YlMDRUDD1EKDbwWwHBk0axFU49lk', section:'pyq', board:'DBATU' },
  { key:'dbatu-2', label:'DBATU Question Papers 2', id:'1MOlWPY4tcmA3H3dBQnczf9_emiAkCh0T', section:'pyq', board:'DBATU' },
  { key:'msbte', label:'MSBTE IT & CO', id:'1yDKVz-ObRfclR0Bk6fT9O1ByjCsYmeo8', section:'pyq', board:'MSBTE' },
  { key:'micro', label:'Micro Projects', id:'1nv8bVPK9k2ZyPw-Ch1CeLCRT6Yq3BDKM', section:'micro', board:'MSBTE' },
];
