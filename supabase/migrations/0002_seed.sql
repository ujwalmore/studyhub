-- Seed catalog: 8 products, 3 bundles, STUDY20 (checked in live space 2026-12-19).
-- DSA seeded at recommended ₹49 (space showed ₹1, likely a test price — owner to confirm).
insert into public.products (id,slug,title,description,board,department,semester,type,price,original_price,rating,sales,emoji,gradient,featured) values
('dsa','data-structures-algorithms','Data Structures & Algorithms','Complete DSA notes for MSBTE Computer Engineering, Sem 3.','MSBTE','Computer Engineering',3,'Notes',49,99,4.9,1240,'🌳','from-pink-400 via-violet-500 to-blue-500',true),
('os','operating-system-imp','Operating System IMP Questions','Most important Operating System exam questions with model answers, MSBTE Sem 5.','MSBTE','Computer Engineering',5,'IMP Questions',29,79,4.8,860,'💻','from-violet-500 via-purple-500 to-pink-500',false),
('webdev','web-development-mini-project','Web Development Mini Project','E-commerce web mini project with source code and report, MSBTE Sem 5.','MSBTE','Computer Engineering',5,'Mini Project',149,399,5.0,430,'🛒','from-blue-400 via-violet-500 to-pink-500',true),
('dbms','dbms-notes','Database Management Systems','Complete DBMS notes for DBATU Sem 4 — ER models, SQL, normalisation, transactions.','DBATU','Computer Science',4,'Notes',59,129,4.9,980,'🗄️','from-sky-400 via-blue-500 to-violet-600',false),
('cn','computer-networks-imp','Computer Networks IMP','Computer Networks important questions with answers, MSBTE IT Sem 4.','MSBTE','Information Technology',4,'IMP Questions',29,79,4.7,640,'🌐','from-pink-400 via-rose-400 to-violet-500',false),
('python','python-micro-project','Python Micro Project','Python micro project with source code and report, DBATU IT Sem 3.','DBATU','Information Technology',3,'Micro Project',99,249,4.9,520,'🐍','from-emerald-400 via-teal-500 to-blue-500',false),
('maths','engineering-mathematics-iii','Engineering Mathematics III','Engineering Mathematics III notes with solved problems, MSBTE Sem 3.','MSBTE','Computer Engineering',3,'Notes',39,99,4.8,1100,'📐','from-amber-400 via-pink-500 to-violet-600',false),
('java','java-programming-notes','Java Programming Notes','Complete Java Programming notes — OOP, collections, JDBC — MSBTE Sem 4.','MSBTE','Computer Engineering',4,'Notes',49,119,4.9,1320,'☕','from-orange-400 via-pink-500 to-violet-600',true)
on conflict (id) do update set price=excluded.price, title=excluded.title;

insert into public.bundles (id,title,semester,price,original_price,emoji,gradient) values
('b3','Sem 3 Complete Bundle (6 subjects)',3,279,399,'🎒','from-pink-400 via-violet-500 to-blue-500'),
('b5','Sem 5 Complete Bundle (5 subjects)',5,244,349,'🚀','from-violet-500 via-purple-500 to-blue-500'),
('b4','Sem 4 Complete Bundle (7 subjects)',4,349,499,'🏆','from-blue-400 via-violet-500 to-pink-500')
on conflict (id) do update set price=excluded.price, title=excluded.title;

-- Bundle contents from current catalog (extend in admin as products are added)
insert into public.bundle_products (bundle_id,product_id) values
('b3','dsa'),('b3','maths'),('b3','python'),
('b4','dbms'),('b4','cn'),('b4','java'),
('b5','os'),('b5','webdev')
on conflict do nothing;

insert into public.coupons (code,percent_off,applies_to,active) values
('STUDY20',20,'bundles',true)
on conflict (code) do update set percent_off=excluded.percent_off, active=true;
