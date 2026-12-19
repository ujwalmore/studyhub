// Auto-generated quiz catalogue + SAMPLE MCQ bank (see scripts note in README).
// Departments x Semester 1-8 subject catalogue for Daily Quiz / MCQ practice.
// Seed questions are clearly-labelled samples (is_sample) so every department/
// semester/subject has practice questions before admin adds real ones in
// Admin -> Quiz. Migration 0011 seeds the same catalogue + questions in Supabase.
export const QUIZ_DEPARTMENTS = ["CSE", "IT", "AIML", "AI-DS", "EXTC", "ECE", "Electrical", "Mechanical", "Civil", "Chemical"];
export const QUIZ_CATALOG = {
 "CSE": {
  "name": "Computer Science & Engineering",
  "icon": "💻",
  "semesters": {
   "1": [
    "Engineering Mathematics I",
    "Engineering Physics",
    "Engineering Chemistry",
    "Programming for Problem Solving"
   ],
   "2": [
    "Engineering Mathematics II",
    "Basic Electrical Engineering",
    "Basic Electronics Engineering",
    "Engineering Graphics"
   ],
   "3": [
    "Data Structures & Algorithms",
    "Digital Logic Design",
    "Discrete Mathematics",
    "OOP with Java"
   ],
   "4": [
    "Database Management Systems",
    "Operating Systems",
    "Computer Networks",
    "Theory of Computation"
   ],
   "5": [
    "Design & Analysis of Algorithms",
    "Software Engineering",
    "Web Technology",
    "Compiler Design"
   ],
   "6": [
    "Machine Learning",
    "Computer Graphics",
    "Information Security",
    "Mobile App Development"
   ],
   "7": [
    "Artificial Intelligence",
    "Big Data Analytics",
    "Cloud Computing",
    "Internet of Things"
   ],
   "8": [
    "Distributed Systems",
    "Blockchain Technology",
    "Cyber Security",
    "Natural Language Processing"
   ]
  }
 },
 "IT": {
  "name": "Information Technology",
  "icon": "🖥️",
  "semesters": {
   "1": [
    "Engineering Mathematics I",
    "Engineering Physics",
    "Engineering Chemistry",
    "Programming for Problem Solving"
   ],
   "2": [
    "Engineering Mathematics II",
    "Basic Electrical Engineering",
    "Basic Electronics Engineering",
    "Engineering Graphics"
   ],
   "3": [
    "Data Structures & Algorithms",
    "Digital Logic Design",
    "Discrete Mathematics",
    "OOP with Java"
   ],
   "4": [
    "Database Management Systems",
    "Operating Systems",
    "Computer Networks",
    "Web Technology"
   ],
   "5": [
    "Design & Analysis of Algorithms",
    "Software Engineering",
    "Computer Graphics",
    "Data Mining"
   ],
   "6": [
    "Machine Learning",
    "Information Security",
    "Mobile App Development",
    "Cloud Computing"
   ],
   "7": [
    "Artificial Intelligence",
    "Big Data Analytics",
    "Internet of Things",
    "E-Commerce & ERP"
   ],
   "8": [
    "Distributed Systems",
    "Blockchain Technology",
    "Cyber Security",
    "Natural Language Processing"
   ]
  }
 },
 "AIML": {
  "name": "AI & Machine Learning",
  "icon": "🤖",
  "semesters": {
   "1": [
    "Engineering Mathematics I",
    "Engineering Physics",
    "Engineering Chemistry",
    "Programming for Problem Solving"
   ],
   "2": [
    "Engineering Mathematics II",
    "Basic Electrical Engineering",
    "Basic Electronics Engineering",
    "Engineering Graphics"
   ],
   "3": [
    "Data Structures & Algorithms",
    "Probability & Statistics",
    "Python Programming",
    "Digital Logic Design"
   ],
   "4": [
    "Database Management Systems",
    "Operating Systems",
    "Data Science Foundations",
    "Computer Networks"
   ],
   "5": [
    "Machine Learning",
    "Design & Analysis of Algorithms",
    "Web Technology",
    "Statistical Learning"
   ],
   "6": [
    "Deep Learning",
    "Computer Vision",
    "Natural Language Processing",
    "Information Security"
   ],
   "7": [
    "Reinforcement Learning",
    "Big Data Analytics",
    "Cloud Computing",
    "Internet of Things"
   ],
   "8": [
    "Generative AI",
    "MLOps",
    "Blockchain Technology",
    "Cyber Security"
   ]
  }
 },
 "AI-DS": {
  "name": "AI & Data Science",
  "icon": "📊",
  "semesters": {
   "1": [
    "Engineering Mathematics I",
    "Engineering Physics",
    "Engineering Chemistry",
    "Programming for Problem Solving"
   ],
   "2": [
    "Engineering Mathematics II",
    "Basic Electrical Engineering",
    "Basic Electronics Engineering",
    "Engineering Graphics"
   ],
   "3": [
    "Data Structures & Algorithms",
    "Probability & Statistics",
    "Python Programming",
    "Discrete Mathematics"
   ],
   "4": [
    "Database Management Systems",
    "Data Visualization",
    "Operating Systems",
    "Computer Networks"
   ],
   "5": [
    "Machine Learning",
    "Data Mining",
    "Design & Analysis of Algorithms",
    "Web Technology"
   ],
   "6": [
    "Deep Learning",
    "Big Data Analytics",
    "Computer Vision",
    "Natural Language Processing"
   ],
   "7": [
    "Business Analytics",
    "Cloud Computing",
    "Internet of Things",
    "Information Security"
   ],
   "8": [
    "Generative AI",
    "MLOps",
    "Distributed Systems",
    "Blockchain Technology"
   ]
  }
 },
 "EXTC": {
  "name": "Electronics & Telecommunication",
  "icon": "📡",
  "semesters": {
   "1": [
    "Engineering Mathematics I",
    "Engineering Physics",
    "Engineering Chemistry",
    "Programming for Problem Solving"
   ],
   "2": [
    "Engineering Mathematics II",
    "Basic Electrical Engineering",
    "Basic Electronics Engineering",
    "Engineering Graphics"
   ],
   "3": [
    "Electronic Devices & Circuits",
    "Digital Electronics",
    "Signals & Systems",
    "Network Theory"
   ],
   "4": [
    "Analog Circuits",
    "Microprocessors",
    "Control Systems",
    "Electromagnetic Theory"
   ],
   "5": [
    "Digital Signal Processing",
    "Communication Systems",
    "Microcontrollers",
    "Antenna & Wave Propagation"
   ],
   "6": [
    "VLSI Design",
    "Embedded Systems",
    "Optical Communication",
    "Wireless Communication"
   ],
   "7": [
    "Internet of Things",
    "5G Communication",
    "Image Processing",
    "Satellite Communication"
   ],
   "8": [
    "RF & Microwave Engineering",
    "Biomedical Electronics",
    "Smart Sensors",
    "Industrial Automation"
   ]
  }
 },
 "ECE": {
  "name": "Electronics & Communication",
  "icon": "🔌",
  "semesters": {
   "1": [
    "Engineering Mathematics I",
    "Engineering Physics",
    "Engineering Chemistry",
    "Programming for Problem Solving"
   ],
   "2": [
    "Engineering Mathematics II",
    "Basic Electrical Engineering",
    "Basic Electronics Engineering",
    "Engineering Graphics"
   ],
   "3": [
    "Electronic Devices & Circuits",
    "Digital Electronics",
    "Signals & Systems",
    "Network Theory"
   ],
   "4": [
    "Analog Circuits",
    "Microprocessors",
    "Control Systems",
    "Electromagnetic Theory"
   ],
   "5": [
    "Digital Signal Processing",
    "Communication Systems",
    "Microcontrollers",
    "Antenna & Wave Propagation"
   ],
   "6": [
    "VLSI Design",
    "Embedded Systems",
    "Optical Communication",
    "Wireless Communication"
   ],
   "7": [
    "Internet of Things",
    "Image Processing",
    "Satellite Communication",
    "5G Communication"
   ],
   "8": [
    "RF & Microwave Engineering",
    "Biomedical Electronics",
    "Smart Sensors",
    "Industrial Automation"
   ]
  }
 },
 "Electrical": {
  "name": "Electrical Engineering",
  "icon": "⚡",
  "semesters": {
   "1": [
    "Engineering Mathematics I",
    "Engineering Physics",
    "Engineering Chemistry",
    "Programming for Problem Solving"
   ],
   "2": [
    "Engineering Mathematics II",
    "Basic Electrical Engineering",
    "Basic Electronics Engineering",
    "Engineering Graphics"
   ],
   "3": [
    "Electrical Machines I",
    "Network Theory",
    "Analog Circuits",
    "Electrical Measurements"
   ],
   "4": [
    "Electrical Machines II",
    "Power Systems I",
    "Control Systems",
    "Digital Electronics"
   ],
   "5": [
    "Power Systems II",
    "Power Electronics",
    "Microprocessors",
    "Electromagnetic Theory"
   ],
   "6": [
    "Switchgear & Protection",
    "Electrical Drives",
    "Renewable Energy Systems",
    "Embedded Systems"
   ],
   "7": [
    "High Voltage Engineering",
    "Smart Grid",
    "Internet of Things",
    "Power System Operation"
   ],
   "8": [
    "FACTS",
    "Electric Vehicles",
    "Industrial Automation",
    "Energy Management"
   ]
  }
 },
 "Mechanical": {
  "name": "Mechanical Engineering",
  "icon": "⚙️",
  "semesters": {
   "1": [
    "Engineering Mathematics I",
    "Engineering Physics",
    "Engineering Chemistry",
    "Programming for Problem Solving"
   ],
   "2": [
    "Engineering Mathematics II",
    "Basic Electrical Engineering",
    "Basic Electronics Engineering",
    "Engineering Graphics"
   ],
   "3": [
    "Thermodynamics",
    "Strength of Materials",
    "Fluid Mechanics",
    "Manufacturing Processes"
   ],
   "4": [
    "Theory of Machines",
    "Heat Transfer",
    "Material Science",
    "Machine Drawing"
   ],
   "5": [
    "Design of Machine Elements",
    "IC Engines",
    "Refrigeration & Air Conditioning",
    "Production Technology"
   ],
   "6": [
    "CAD/CAM",
    "Finite Element Analysis",
    "Automobile Engineering",
    "Mechatronics"
   ],
   "7": [
    "Robotics",
    "Industrial Engineering",
    "Renewable Energy Systems",
    "Quality Management"
   ],
   "8": [
    "Additive Manufacturing",
    "Electric Vehicles",
    "Project Management",
    "Maintenance Engineering"
   ]
  }
 },
 "Civil": {
  "name": "Civil Engineering",
  "icon": "🏗️",
  "semesters": {
   "1": [
    "Engineering Mathematics I",
    "Engineering Physics",
    "Engineering Chemistry",
    "Programming for Problem Solving"
   ],
   "2": [
    "Engineering Mathematics II",
    "Basic Electrical Engineering",
    "Basic Electronics Engineering",
    "Engineering Graphics"
   ],
   "3": [
    "Strength of Materials",
    "Surveying",
    "Fluid Mechanics",
    "Building Materials & Construction"
   ],
   "4": [
    "Structural Analysis",
    "Concrete Technology",
    "Geotechnical Engineering",
    "Transportation Engineering"
   ],
   "5": [
    "RCC Design",
    "Steel Structures",
    "Hydrology",
    "Environmental Engineering"
   ],
   "6": [
    "Foundation Engineering",
    "Water Resources Engineering",
    "Construction Management",
    "GIS & Remote Sensing"
   ],
   "7": [
    "Earthquake Engineering",
    "Bridge Engineering",
    "Traffic Engineering",
    "Smart Cities"
   ],
   "8": [
    "Green Buildings",
    "Project Management",
    "Estimation & Costing",
    "Urban Planning"
   ]
  }
 },
 "Chemical": {
  "name": "Chemical Engineering",
  "icon": "🧪",
  "semesters": {
   "1": [
    "Engineering Mathematics I",
    "Engineering Physics",
    "Engineering Chemistry",
    "Programming for Problem Solving"
   ],
   "2": [
    "Engineering Mathematics II",
    "Basic Electrical Engineering",
    "Basic Electronics Engineering",
    "Engineering Graphics"
   ],
   "3": [
    "Chemical Process Calculations",
    "Fluid Mechanics",
    "Thermodynamics",
    "Heat Transfer"
   ],
   "4": [
    "Mass Transfer I",
    "Chemical Reaction Engineering I",
    "Mechanical Operations",
    "Material Science"
   ],
   "5": [
    "Mass Transfer II",
    "Chemical Reaction Engineering II",
    "Process Control",
    "Transport Phenomena"
   ],
   "6": [
    "Chemical Plant Design",
    "Process Equipment Design",
    "Environmental Engineering",
    "Petrochemical Technology"
   ],
   "7": [
    "Biochemical Engineering",
    "Polymer Technology",
    "Process Safety",
    "Renewable Energy Systems"
   ],
   "8": [
    "Process Optimization",
    "Green Chemistry",
    "Project Management",
    "Industrial Management"
   ]
  }
 }
};
export const QUIZ_SUBJECTS = ["5G Communication", "Additive Manufacturing", "Analog Circuits", "Antenna & Wave Propagation", "Artificial Intelligence", "Automobile Engineering", "Basic Electrical Engineering", "Basic Electronics Engineering", "Big Data Analytics", "Biochemical Engineering", "Biomedical Electronics", "Blockchain Technology", "Bridge Engineering", "Building Materials & Construction", "Business Analytics", "CAD/CAM", "Chemical Plant Design", "Chemical Process Calculations", "Chemical Reaction Engineering I", "Chemical Reaction Engineering II", "Cloud Computing", "Communication Systems", "Compiler Design", "Computer Graphics", "Computer Networks", "Computer Vision", "Concrete Technology", "Construction Management", "Control Systems", "Cyber Security", "Data Mining", "Data Science Foundations", "Data Structures & Algorithms", "Data Visualization", "Database Management Systems", "Deep Learning", "Design & Analysis of Algorithms", "Design of Machine Elements", "Digital Electronics", "Digital Logic Design", "Digital Signal Processing", "Discrete Mathematics", "Distributed Systems", "E-Commerce & ERP", "Earthquake Engineering", "Electric Vehicles", "Electrical Drives", "Electrical Machines I", "Electrical Machines II", "Electrical Measurements", "Electromagnetic Theory", "Electronic Devices & Circuits", "Embedded Systems", "Energy Management", "Engineering Chemistry", "Engineering Graphics", "Engineering Mathematics I", "Engineering Mathematics II", "Engineering Physics", "Environmental Engineering", "Estimation & Costing", "FACTS", "Finite Element Analysis", "Fluid Mechanics", "Foundation Engineering", "GIS & Remote Sensing", "Generative AI", "Geotechnical Engineering", "Green Buildings", "Green Chemistry", "Heat Transfer", "High Voltage Engineering", "Hydrology", "IC Engines", "Image Processing", "Industrial Automation", "Industrial Engineering", "Industrial Management", "Information Security", "Internet of Things", "MLOps", "Machine Drawing", "Machine Learning", "Maintenance Engineering", "Manufacturing Processes", "Mass Transfer I", "Mass Transfer II", "Material Science", "Mechanical Operations", "Mechatronics", "Microcontrollers", "Microprocessors", "Mobile App Development", "Natural Language Processing", "Network Theory", "OOP with Java", "Operating Systems", "Optical Communication", "Petrochemical Technology", "Polymer Technology", "Power Electronics", "Power System Operation", "Power Systems I", "Power Systems II", "Probability & Statistics", "Process Control", "Process Equipment Design", "Process Optimization", "Process Safety", "Production Technology", "Programming for Problem Solving", "Project Management", "Python Programming", "Quality Management", "RCC Design", "RF & Microwave Engineering", "Refrigeration & Air Conditioning", "Reinforcement Learning", "Renewable Energy Systems", "Robotics", "Satellite Communication", "Signals & Systems", "Smart Cities", "Smart Grid", "Smart Sensors", "Software Engineering", "Statistical Learning", "Steel Structures", "Strength of Materials", "Structural Analysis", "Surveying", "Switchgear & Protection", "Theory of Computation", "Theory of Machines", "Thermodynamics", "Traffic Engineering", "Transport Phenomena", "Transportation Engineering", "Urban Planning", "VLSI Design", "Water Resources Engineering", "Web Technology", "Wireless Communication"];
export const seedQuizQuestions = [
 {
  "id": "seed-1",
  "department": "EXTC",
  "subject": "5G Communication",
  "board": "Both",
  "semester": 7,
  "question": "5G mainly improves over 4G in:",
  "options": [
   "only coverage",
   "battery size",
   "screen size",
   "speed, latency and device density"
  ],
  "correct_index": 3,
  "explanation": "eMBB, URLLC and mMTC are 5G goals.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-2",
  "department": "EXTC",
  "subject": "5G Communication",
  "board": "Both",
  "semester": 7,
  "question": "Millimetre waves in 5G offer:",
  "options": [
   "no bandwidth",
   "underwater use",
   "large bandwidth but short range",
   "long range only"
  ],
  "correct_index": 2,
  "explanation": "High frequency = more bandwidth, more loss.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-3",
  "department": "Mechanical",
  "subject": "Additive Manufacturing",
  "board": "Both",
  "semester": 8,
  "question": "3D printing builds parts by:",
  "options": [
   "adding material layer by layer",
   "removing material",
   "casting only",
   "forging"
  ],
  "correct_index": 0,
  "explanation": "Additive process.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-4",
  "department": "Mechanical",
  "subject": "Additive Manufacturing",
  "board": "Both",
  "semester": 8,
  "question": "FDM printing uses:",
  "options": [
   "paper",
   "melted thermoplastic filament",
   "metal powder only",
   "liquid resin only"
  ],
  "correct_index": 1,
  "explanation": "Fused Deposition Modelling.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-5",
  "department": "EXTC",
  "subject": "Analog Circuits",
  "board": "Both",
  "semester": 4,
  "question": "An op-amp in negative feedback ideally has:",
  "options": [
   "zero gain",
   "open loop",
   "virtual short between inputs",
   "infinite output"
  ],
  "correct_index": 2,
  "explanation": "V+ approximately equals V- with negative feedback.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-6",
  "department": "EXTC",
  "subject": "Analog Circuits",
  "board": "Both",
  "semester": 4,
  "question": "A common-emitter amplifier provides:",
  "options": [
   "voltage gain with phase inversion",
   "no gain",
   "current gain only",
   "phase shift of 0 degrees"
  ],
  "correct_index": 0,
  "explanation": "CE output is 180 degrees out of phase.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-7",
  "department": "EXTC",
  "subject": "Antenna & Wave Propagation",
  "board": "Both",
  "semester": 5,
  "question": "Antenna gain is measured in:",
  "options": [
   "watts",
   "ohms",
   "hertz",
   "dBi"
  ],
  "correct_index": 3,
  "explanation": "Gain relative to isotropic radiator.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-8",
  "department": "EXTC",
  "subject": "Antenna & Wave Propagation",
  "board": "Both",
  "semester": 5,
  "question": "Sky wave propagation uses reflection from:",
  "options": [
   "sea only",
   "ionosphere",
   "troposphere",
   "ground only"
  ],
  "correct_index": 1,
  "explanation": "Ionosphere reflects HF waves.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-9",
  "department": "CSE",
  "subject": "Artificial Intelligence",
  "board": "Both",
  "semester": 7,
  "question": "Which search uses a heuristic to guide exploration?",
  "options": [
   "Breadth-first search",
   "Depth-first search",
   "Uniform-cost only",
   "A* search"
  ],
  "correct_index": 3,
  "explanation": "A* uses f = g + h.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-10",
  "department": "CSE",
  "subject": "Artificial Intelligence",
  "board": "Both",
  "semester": 7,
  "question": "A Turing test checks whether a machine can:",
  "options": [
   "pass a maths exam",
   "exhibit behaviour indistinguishable from a human",
   "run faster than humans",
   "store more data"
  ],
  "correct_index": 1,
  "explanation": "It tests human-like conversation.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-11",
  "department": "Mechanical",
  "subject": "Automobile Engineering",
  "board": "Both",
  "semester": 6,
  "question": "Clutch is located between:",
  "options": [
   "engine and gearbox",
   "gearbox and wheels",
   "radiator and engine",
   "brake and wheel"
  ],
  "correct_index": 0,
  "explanation": "Connects/disconnects engine power.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-12",
  "department": "Mechanical",
  "subject": "Automobile Engineering",
  "board": "Both",
  "semester": 6,
  "question": "Differential allows wheels to rotate at:",
  "options": [
   "double speed",
   "different speeds while turning",
   "same speed always",
   "zero speed"
  ],
  "correct_index": 1,
  "explanation": "Outer wheel travels more distance.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-13",
  "department": "CSE",
  "subject": "Basic Electrical Engineering",
  "board": "Both",
  "semester": 2,
  "question": "Ohm's law states:",
  "options": [
   "V = I/R",
   "V = IR",
   "P = VI only",
   "I = V/R^2"
  ],
  "correct_index": 1,
  "explanation": "Voltage equals current times resistance.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-14",
  "department": "CSE",
  "subject": "Basic Electrical Engineering",
  "board": "Both",
  "semester": 2,
  "question": "In a series circuit, the quantity same through all elements is:",
  "options": [
   "voltage",
   "power",
   "resistance",
   "current"
  ],
  "correct_index": 3,
  "explanation": "Series elements share the same current.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-15",
  "department": "CSE",
  "subject": "Basic Electronics Engineering",
  "board": "Both",
  "semester": 2,
  "question": "A diode conducts mainly in:",
  "options": [
   "reverse bias",
   "no bias",
   "breakdown only",
   "forward bias"
  ],
  "correct_index": 3,
  "explanation": "Forward bias lowers the barrier for current flow.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-16",
  "department": "CSE",
  "subject": "Basic Electronics Engineering",
  "board": "Both",
  "semester": 2,
  "question": "Number system with base 2 is:",
  "options": [
   "binary",
   "octal",
   "decimal",
   "hexadecimal"
  ],
  "correct_index": 0,
  "explanation": "Binary uses digits 0 and 1.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-17",
  "department": "CSE",
  "subject": "Big Data Analytics",
  "board": "Both",
  "semester": 7,
  "question": "The 3 Vs of big data are volume, velocity and:",
  "options": [
   "voltage",
   "version",
   "variety",
   "value only"
  ],
  "correct_index": 2,
  "explanation": "Volume, velocity, variety are the classic 3 Vs.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-18",
  "department": "CSE",
  "subject": "Big Data Analytics",
  "board": "Both",
  "semester": 7,
  "question": "Hadoop's distributed file system is called:",
  "options": [
   "HDFS",
   "NTFS",
   "FAT32",
   "ext4"
  ],
  "correct_index": 0,
  "explanation": "HDFS stores data across cluster nodes.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-19",
  "department": "Chemical",
  "subject": "Biochemical Engineering",
  "board": "Both",
  "semester": 7,
  "question": "Fermentation uses microorganisms to produce:",
  "options": [
   "fuel from coal",
   "products like ethanol/antibiotics",
   "steel",
   "plastic only"
  ],
  "correct_index": 1,
  "explanation": "Bioconversion process.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-20",
  "department": "Chemical",
  "subject": "Biochemical Engineering",
  "board": "Both",
  "semester": 7,
  "question": "Bioreactor provides controlled environment for:",
  "options": [
   "distillation",
   "filtration only",
   "drying",
   "cell growth"
  ],
  "correct_index": 3,
  "explanation": "Temperature, pH, oxygen control.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-21",
  "department": "EXTC",
  "subject": "Biomedical Electronics",
  "board": "Both",
  "semester": 8,
  "question": "ECG measures electrical activity of:",
  "options": [
   "brain",
   "muscles only",
   "lungs",
   "heart"
  ],
  "correct_index": 3,
  "explanation": "Electrocardiogram records heart signals.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-22",
  "department": "EXTC",
  "subject": "Biomedical Electronics",
  "board": "Both",
  "semester": 8,
  "question": "EEG is used to record activity of:",
  "options": [
   "brain",
   "heart",
   "kidney",
   "liver"
  ],
  "correct_index": 0,
  "explanation": "Electroencephalogram measures brain waves.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-23",
  "department": "CSE",
  "subject": "Blockchain Technology",
  "board": "Both",
  "semester": 8,
  "question": "Each block in a blockchain contains:",
  "options": [
   "hash of previous block",
   "only transactions",
   "a password",
   "IP address"
  ],
  "correct_index": 0,
  "explanation": "Linking hashes makes tampering evident.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-24",
  "department": "CSE",
  "subject": "Blockchain Technology",
  "board": "Both",
  "semester": 8,
  "question": "Smart contracts run on:",
  "options": [
   "an email server",
   "a blockchain platform such as Ethereum",
   "a web browser only",
   "a spreadsheet"
  ],
  "correct_index": 1,
  "explanation": "They execute automatically when conditions meet.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-25",
  "department": "Civil",
  "subject": "Bridge Engineering",
  "board": "Both",
  "semester": 7,
  "question": "Abutments of a bridge support:",
  "options": [
   "ends of bridge span",
   "middle only",
   "road surface only",
   "railings"
  ],
  "correct_index": 0,
  "explanation": "Transfer load to ground.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-26",
  "department": "Civil",
  "subject": "Bridge Engineering",
  "board": "Both",
  "semester": 7,
  "question": "Suspension bridges are suitable for:",
  "options": [
   "very long spans",
   "small culverts",
   "underground tunnels",
   "short footpaths only"
  ],
  "correct_index": 0,
  "explanation": "Cables carry deck load.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-27",
  "department": "Civil",
  "subject": "Building Materials & Construction",
  "board": "Both",
  "semester": 3,
  "question": "Initial setting time of ordinary Portland cement is about:",
  "options": [
   "5 minutes",
   "2 hours",
   "24 hours",
   "30 minutes"
  ],
  "correct_index": 3,
  "explanation": "OPC initial set ~30 min.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-28",
  "department": "Civil",
  "subject": "Building Materials & Construction",
  "board": "Both",
  "semester": 3,
  "question": "Which brick is best quality?",
  "options": [
   "Third class brick",
   "Overburnt brick",
   "Underburnt brick",
   "First class brick"
  ],
  "correct_index": 3,
  "explanation": "Well burnt, sharp edges.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-29",
  "department": "AI-DS",
  "subject": "Business Analytics",
  "board": "Both",
  "semester": 7,
  "question": "KPI stands for:",
  "options": [
   "Known Process Index",
   "Key Profit Input",
   "Knowledge Processing Interface",
   "Key Performance Indicator"
  ],
  "correct_index": 3,
  "explanation": "KPIs measure business performance.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-30",
  "department": "AI-DS",
  "subject": "Business Analytics",
  "board": "Both",
  "semester": 7,
  "question": "Descriptive analytics answers:",
  "options": [
   "what happened",
   "what will happen",
   "what should we do",
   "why it will happen"
  ],
  "correct_index": 0,
  "explanation": "It summarises past data.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-31",
  "department": "Mechanical",
  "subject": "CAD/CAM",
  "board": "Both",
  "semester": 6,
  "question": "CAD is mainly used for:",
  "options": [
   "marketing",
   "design and drafting",
   "manufacturing only",
   "accounting"
  ],
  "correct_index": 1,
  "explanation": "Computer Aided Design.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-32",
  "department": "Mechanical",
  "subject": "CAD/CAM",
  "board": "Both",
  "semester": 6,
  "question": "CAM converts design into:",
  "options": [
   "drawings only",
   "reports",
   "bills",
   "machine tool instructions"
  ],
  "correct_index": 3,
  "explanation": "Computer Aided Manufacturing.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-33",
  "department": "Chemical",
  "subject": "Chemical Plant Design",
  "board": "Both",
  "semester": 6,
  "question": "PFD in plant design stands for:",
  "options": [
   "Plant Finance Document",
   "Pipe Fitting Design",
   "Process Failure Data",
   "Process Flow Diagram"
  ],
  "correct_index": 3,
  "explanation": "Shows equipment and streams.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-34",
  "department": "Chemical",
  "subject": "Chemical Plant Design",
  "board": "Both",
  "semester": 6,
  "question": "HAZOP study identifies:",
  "options": [
   "market demand",
   "land price",
   "worker salary",
   "process hazards and operability problems"
  ],
  "correct_index": 3,
  "explanation": "Safety review method.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-35",
  "department": "Chemical",
  "subject": "Chemical Process Calculations",
  "board": "Both",
  "semester": 3,
  "question": "Material balance is based on conservation of:",
  "options": [
   "mass",
   "energy only",
   "momentum",
   "volume"
  ],
  "correct_index": 0,
  "explanation": "Input = output + accumulation.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-36",
  "department": "Chemical",
  "subject": "Chemical Process Calculations",
  "board": "Both",
  "semester": 3,
  "question": "Mole fraction is ratio of moles of component to:",
  "options": [
   "pressure",
   "total moles",
   "total mass",
   "volume"
  ],
  "correct_index": 1,
  "explanation": "Dimensionless composition.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-37",
  "department": "Chemical",
  "subject": "Chemical Reaction Engineering I",
  "board": "Both",
  "semester": 4,
  "question": "For a first-order reaction, rate is proportional to:",
  "options": [
   "concentration squared",
   "temperature only",
   "pressure only",
   "concentration"
  ],
  "correct_index": 3,
  "explanation": "-rA = k CA.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-38",
  "department": "Chemical",
  "subject": "Chemical Reaction Engineering I",
  "board": "Both",
  "semester": 4,
  "question": "CSTR is also called:",
  "options": [
   "plug flow reactor",
   "batch reactor only",
   "packed bed only",
   "mixed flow reactor"
  ],
  "correct_index": 3,
  "explanation": "Contents well mixed.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-39",
  "department": "Chemical",
  "subject": "Chemical Reaction Engineering II",
  "board": "Both",
  "semester": 5,
  "question": "Catalyst increases reaction rate by:",
  "options": [
   "changing equilibrium",
   "consuming itself",
   "lowering activation energy",
   "increasing temperature"
  ],
  "correct_index": 2,
  "explanation": "Provides alternate path.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-40",
  "department": "Chemical",
  "subject": "Chemical Reaction Engineering II",
  "board": "Both",
  "semester": 5,
  "question": "Selectivity means fraction of reactant converted to:",
  "options": [
   "heat",
   "desired product",
   "all products",
   "waste only"
  ],
  "correct_index": 1,
  "explanation": "Important for multiple reactions.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-41",
  "department": "CSE",
  "subject": "Cloud Computing",
  "board": "Both",
  "semester": 7,
  "question": "Which cloud model provides virtual machines and storage?",
  "options": [
   "IaaS",
   "SaaS",
   "PaaS only",
   "DaaS only"
  ],
  "correct_index": 0,
  "explanation": "Infrastructure as a Service gives VMs/storage.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-42",
  "department": "CSE",
  "subject": "Cloud Computing",
  "board": "Both",
  "semester": 7,
  "question": "A major benefit of cloud computing is:",
  "options": [
   "no internet needed",
   "fixed capacity",
   "manual hardware upgrades",
   "elastic scaling on demand"
  ],
  "correct_index": 3,
  "explanation": "Resources scale up/down as needed.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-43",
  "department": "EXTC",
  "subject": "Communication Systems",
  "board": "Both",
  "semester": 5,
  "question": "In AM, which parameter of carrier varies with message?",
  "options": [
   "Wavelength only",
   "Amplitude",
   "Frequency",
   "Phase"
  ],
  "correct_index": 1,
  "explanation": "Amplitude Modulation varies carrier amplitude.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-44",
  "department": "EXTC",
  "subject": "Communication Systems",
  "board": "Both",
  "semester": 5,
  "question": "FM is generally more immune to noise than AM because:",
  "options": [
   "it uses less bandwidth",
   "amplitude is constant only",
   "it needs no carrier",
   "information is in frequency variation"
  ],
  "correct_index": 3,
  "explanation": "Noise mostly affects amplitude.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-45",
  "department": "CSE",
  "subject": "Compiler Design",
  "board": "Both",
  "semester": 5,
  "question": "The first phase of a compiler is:",
  "options": [
   "optimisation",
   "lexical analysis",
   "syntax analysis",
   "code generation"
  ],
  "correct_index": 1,
  "explanation": "Lexer converts source into tokens first.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-46",
  "department": "CSE",
  "subject": "Compiler Design",
  "board": "Both",
  "semester": 5,
  "question": "A grammar with left recursion is a problem for:",
  "options": [
   "code generation",
   "top-down parsing",
   "bottom-up parsing",
   "lexical analysis"
  ],
  "correct_index": 1,
  "explanation": "Recursive descent can loop on left recursion.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-47",
  "department": "CSE",
  "subject": "Computer Graphics",
  "board": "Both",
  "semester": 6,
  "question": "Bresenham's algorithm is used for drawing:",
  "options": [
   "circles only",
   "text",
   "shadows",
   "lines"
  ],
  "correct_index": 3,
  "explanation": "Bresenham draws lines using integer arithmetic.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-48",
  "department": "CSE",
  "subject": "Computer Graphics",
  "board": "Both",
  "semester": 6,
  "question": "In RGB model, white is obtained by combining:",
  "options": [
   "black and white",
   "cyan and magenta only",
   "red, green and blue at full intensity",
   "red and blue only"
  ],
  "correct_index": 2,
  "explanation": "Full RGB gives white on screens.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-49",
  "department": "CSE",
  "subject": "Computer Networks",
  "board": "Both",
  "semester": 4,
  "question": "Which layer routes packets between networks?",
  "options": [
   "Data link layer",
   "Transport layer",
   "Application layer",
   "Network layer"
  ],
  "correct_index": 3,
  "explanation": "IP routing happens at the network layer.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-50",
  "department": "CSE",
  "subject": "Computer Networks",
  "board": "Both",
  "semester": 4,
  "question": "HTTP normally uses port:",
  "options": [
   "25",
   "443",
   "80",
   "21"
  ],
  "correct_index": 2,
  "explanation": "HTTP = 80, HTTPS = 443.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-51",
  "department": "AIML",
  "subject": "Computer Vision",
  "board": "Both",
  "semester": 6,
  "question": "Edge detection in images finds:",
  "options": [
   "image format",
   "boundaries where intensity changes sharply",
   "colours only",
   "file size"
  ],
  "correct_index": 1,
  "explanation": "Edges mark object boundaries.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-52",
  "department": "AIML",
  "subject": "Computer Vision",
  "board": "Both",
  "semester": 6,
  "question": "Which operation reduces image size while keeping features?",
  "options": [
   "Pooling",
   "Padding only",
   "Thresholding only",
   "Histogram equalisation"
  ],
  "correct_index": 0,
  "explanation": "Pooling downsamples feature maps.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-53",
  "department": "Civil",
  "subject": "Concrete Technology",
  "board": "Both",
  "semester": 4,
  "question": "Water-cement ratio mainly affects concrete:",
  "options": [
   "strength and workability",
   "colour",
   "weight only",
   "setting colour"
  ],
  "correct_index": 0,
  "explanation": "Lower w/c gives higher strength.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-54",
  "department": "Civil",
  "subject": "Concrete Technology",
  "board": "Both",
  "semester": 4,
  "question": "Curing of concrete is done to:",
  "options": [
   "reduce weight",
   "change colour",
   "gain strength by hydration",
   "dry it quickly"
  ],
  "correct_index": 2,
  "explanation": "Moisture needed for hydration.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-55",
  "department": "Civil",
  "subject": "Construction Management",
  "board": "Both",
  "semester": 6,
  "question": "Bar chart in construction shows:",
  "options": [
   "material quality",
   "worker names",
   "activities against time",
   "cost only"
  ],
  "correct_index": 2,
  "explanation": "Schedule visualisation.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-56",
  "department": "Civil",
  "subject": "Construction Management",
  "board": "Both",
  "semester": 6,
  "question": "Crashing a project means:",
  "options": [
   "shortening duration by adding resources",
   "stopping work",
   "reducing quality",
   "delaying activities"
  ],
  "correct_index": 0,
  "explanation": "Trade cost for time.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-57",
  "department": "EXTC",
  "subject": "Control Systems",
  "board": "Both",
  "semester": 4,
  "question": "Feedback in a control system mainly improves:",
  "options": [
   "power consumption",
   "size",
   "cost only",
   "stability and accuracy"
  ],
  "correct_index": 3,
  "explanation": "Closed loop reduces error and sensitivity.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-58",
  "department": "EXTC",
  "subject": "Control Systems",
  "board": "Both",
  "semester": 4,
  "question": "A system is stable if all poles lie in:",
  "options": [
   "on imaginary axis only",
   "origin only",
   "left half of s-plane",
   "right half of s-plane"
  ],
  "correct_index": 2,
  "explanation": "LHP poles give decaying response.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-59",
  "department": "CSE",
  "subject": "Cyber Security",
  "board": "Both",
  "semester": 8,
  "question": "Phishing mainly tries to:",
  "options": [
   "update software",
   "trick users into revealing credentials",
   "speed up networks",
   "encrypt backups"
  ],
  "correct_index": 1,
  "explanation": "Fake messages steal passwords/data.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-60",
  "department": "CSE",
  "subject": "Cyber Security",
  "board": "Both",
  "semester": 8,
  "question": "Two-factor authentication adds:",
  "options": [
   "a second proof of identity beyond password",
   "a second password only",
   "faster login",
   "public access"
  ],
  "correct_index": 0,
  "explanation": "Something you know + something you have/are.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-61",
  "department": "IT",
  "subject": "Data Mining",
  "board": "Both",
  "semester": 5,
  "question": "Association rule mining finds:",
  "options": [
   "class labels",
   "outliers only",
   "frequently co-occurring items",
   "clusters only"
  ],
  "correct_index": 2,
  "explanation": "Market-basket analysis is the classic example.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-62",
  "department": "IT",
  "subject": "Data Mining",
  "board": "Both",
  "semester": 5,
  "question": "K-means is a:",
  "options": [
   "sorting algorithm",
   "clustering algorithm",
   "classification algorithm",
   "regression model"
  ],
  "correct_index": 1,
  "explanation": "K-means groups data into k clusters.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-63",
  "department": "AIML",
  "subject": "Data Science Foundations",
  "board": "Both",
  "semester": 4,
  "question": "Which step usually comes first in data science workflow?",
  "options": [
   "Data collection and cleaning",
   "Model deployment",
   "Visualisation only",
   "Report printing"
  ],
  "correct_index": 0,
  "explanation": "Clean data is needed before modelling.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-64",
  "department": "AIML",
  "subject": "Data Science Foundations",
  "board": "Both",
  "semester": 4,
  "question": "A histogram is used to show:",
  "options": [
   "distribution of numeric data",
   "parts of a whole only",
   "time series only",
   "relationships of categories"
  ],
  "correct_index": 0,
  "explanation": "Histograms bin numeric values.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-65",
  "department": "CSE",
  "subject": "Data Structures & Algorithms",
  "board": "Both",
  "semester": 3,
  "question": "Time complexity of binary search on a sorted array is:",
  "options": [
   "O(n)",
   "O(n log n)",
   "O(1)",
   "O(log n)"
  ],
  "correct_index": 3,
  "explanation": "Each step halves the search space.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-66",
  "department": "CSE",
  "subject": "Data Structures & Algorithms",
  "board": "Both",
  "semester": 3,
  "question": "Which structure follows LIFO order?",
  "options": [
   "Stack",
   "Queue",
   "Graph",
   "Heap"
  ],
  "correct_index": 0,
  "explanation": "Stack: Last In, First Out.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-67",
  "department": "AI-DS",
  "subject": "Data Visualization",
  "board": "Both",
  "semester": 4,
  "question": "Which chart is best to show trend over time?",
  "options": [
   "Pie chart",
   "Scatter only",
   "Histogram",
   "Line chart"
  ],
  "correct_index": 3,
  "explanation": "Line charts show change over time.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-68",
  "department": "AI-DS",
  "subject": "Data Visualization",
  "board": "Both",
  "semester": 4,
  "question": "A scatter plot shows relationship between:",
  "options": [
   "one category",
   "parts of whole",
   "text length",
   "two numeric variables"
  ],
  "correct_index": 3,
  "explanation": "Points plot x vs y values.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-69",
  "department": "CSE",
  "subject": "Database Management Systems",
  "board": "Both",
  "semester": 4,
  "question": "Which normal form removes partial dependency?",
  "options": [
   "1NF",
   "3NF",
   "BCNF",
   "2NF"
  ],
  "correct_index": 3,
  "explanation": "2NF: non-key attributes depend on the whole key.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-70",
  "department": "CSE",
  "subject": "Database Management Systems",
  "board": "Both",
  "semester": 4,
  "question": "A primary key must be:",
  "options": [
   "nullable and unique",
   "only numeric",
   "same in every table",
   "unique and not null"
  ],
  "correct_index": 3,
  "explanation": "Primary keys uniquely identify rows.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-71",
  "department": "AIML",
  "subject": "Deep Learning",
  "board": "Both",
  "semester": 6,
  "question": "Activation function commonly used in hidden layers today is:",
  "options": [
   "ReLU",
   "sigmoid only",
   "step only",
   "linear only"
  ],
  "correct_index": 0,
  "explanation": "ReLU avoids vanishing gradients better.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-72",
  "department": "AIML",
  "subject": "Deep Learning",
  "board": "Both",
  "semester": 6,
  "question": "CNNs are especially good for:",
  "options": [
   "image data",
   "tabular data only",
   "text only",
   "audio only"
  ],
  "correct_index": 0,
  "explanation": "Convolution extracts spatial features.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-73",
  "department": "CSE",
  "subject": "Design & Analysis of Algorithms",
  "board": "Both",
  "semester": 5,
  "question": "Merge sort worst-case time complexity is:",
  "options": [
   "O(n log n)",
   "O(n^2)",
   "O(n)",
   "O(log n)"
  ],
  "correct_index": 0,
  "explanation": "Divide, sort halves, merge in linear time.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-74",
  "department": "CSE",
  "subject": "Design & Analysis of Algorithms",
  "board": "Both",
  "semester": 5,
  "question": "Dijkstra's algorithm requires edge weights to be:",
  "options": [
   "negative",
   "all equal",
   "integers only",
   "non-negative"
  ],
  "correct_index": 3,
  "explanation": "Negative edges can break Dijkstra's greedy choice.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-75",
  "department": "Mechanical",
  "subject": "Design of Machine Elements",
  "board": "Both",
  "semester": 5,
  "question": "Factor of safety is ratio of:",
  "options": [
   "power to speed",
   "ultimate/yield strength to working stress",
   "load to area",
   "stress to strain"
  ],
  "correct_index": 1,
  "explanation": "Keeps design safe under uncertainty.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-76",
  "department": "Mechanical",
  "subject": "Design of Machine Elements",
  "board": "Both",
  "semester": 5,
  "question": "Shafts are mainly designed for:",
  "options": [
   "thermal stress only",
   "torsion and bending",
   "compression only",
   "buckling only"
  ],
  "correct_index": 1,
  "explanation": "Rotating shafts carry torque.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-77",
  "department": "EXTC",
  "subject": "Digital Electronics",
  "board": "Both",
  "semester": 3,
  "question": "A multiplexer selects:",
  "options": [
   "clock signals",
   "power supply",
   "one of many inputs to output",
   "many outputs from one input"
  ],
  "correct_index": 2,
  "explanation": "MUX routes one input based on select lines.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-78",
  "department": "EXTC",
  "subject": "Digital Electronics",
  "board": "Both",
  "semester": 3,
  "question": "BCD code represents decimal digits using:",
  "options": [
   "1 bit per digit",
   "4 bits per digit",
   "2 bits per digit",
   "8 bits per digit"
  ],
  "correct_index": 1,
  "explanation": "Each decimal digit uses 4 binary bits.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-79",
  "department": "CSE",
  "subject": "Digital Logic Design",
  "board": "Both",
  "semester": 3,
  "question": "A NAND gate output is 0 only when:",
  "options": [
   "any input is 1",
   "all inputs are 0",
   "inputs differ",
   "all inputs are 1"
  ],
  "correct_index": 3,
  "explanation": "NAND is NOT of AND.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-80",
  "department": "CSE",
  "subject": "Digital Logic Design",
  "board": "Both",
  "semester": 3,
  "question": "A flip-flop stores:",
  "options": [
   "1 bit",
   "1 byte",
   "1 word",
   "8 bits"
  ],
  "correct_index": 0,
  "explanation": "A flip-flop is a 1-bit memory element.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-81",
  "department": "EXTC",
  "subject": "Digital Signal Processing",
  "board": "Both",
  "semester": 5,
  "question": "Sampling theorem requires sampling frequency at least:",
  "options": [
   "ten times only",
   "twice the maximum signal frequency",
   "equal to signal frequency",
   "half the signal frequency"
  ],
  "correct_index": 1,
  "explanation": "Nyquist rate = 2 fmax.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-82",
  "department": "EXTC",
  "subject": "Digital Signal Processing",
  "board": "Both",
  "semester": 5,
  "question": "DFT converts a discrete signal to:",
  "options": [
   "analog signal",
   "time domain only",
   "binary code",
   "frequency domain samples"
  ],
  "correct_index": 3,
  "explanation": "DFT gives frequency components.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-83",
  "department": "CSE",
  "subject": "Discrete Mathematics",
  "board": "Both",
  "semester": 3,
  "question": "A relation that is reflexive, symmetric and transitive is:",
  "options": [
   "bijection",
   "equivalence relation",
   "partial order",
   "function"
  ],
  "correct_index": 1,
  "explanation": "These three properties define equivalence relations.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-84",
  "department": "CSE",
  "subject": "Discrete Mathematics",
  "board": "Both",
  "semester": 3,
  "question": "Number of subsets of a set with n elements is:",
  "options": [
   "n!",
   "2n",
   "2^n",
   "n^2"
  ],
  "correct_index": 2,
  "explanation": "Each element is either in or out.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-85",
  "department": "CSE",
  "subject": "Distributed Systems",
  "board": "Both",
  "semester": 8,
  "question": "CAP theorem says a distributed system can guarantee at most two of consistency, availability and:",
  "options": [
   "privacy",
   "portability",
   "partition tolerance",
   "performance"
  ],
  "correct_index": 2,
  "explanation": "CAP: Consistency, Availability, Partition tolerance.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-86",
  "department": "CSE",
  "subject": "Distributed Systems",
  "board": "Both",
  "semester": 8,
  "question": "A major challenge in distributed systems is:",
  "options": [
   "identical state always",
   "partial failures",
   "single clock accuracy",
   "no network delay"
  ],
  "correct_index": 1,
  "explanation": "Nodes can fail independently.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-87",
  "department": "IT",
  "subject": "E-Commerce & ERP",
  "board": "Both",
  "semester": 7,
  "question": "ERP stands for:",
  "options": [
   "Electronic Retail Portal",
   "Extended Routing Protocol",
   "Enterprise Report Printing",
   "Enterprise Resource Planning"
  ],
  "correct_index": 3,
  "explanation": "ERP integrates business processes.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-88",
  "department": "IT",
  "subject": "E-Commerce & ERP",
  "board": "Both",
  "semester": 7,
  "question": "B2C e-commerce means transactions between:",
  "options": [
   "business and business",
   "consumer and consumer",
   "government and citizen",
   "business and consumer"
  ],
  "correct_index": 3,
  "explanation": "B2C = Business to Consumer.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-89",
  "department": "Civil",
  "subject": "Earthquake Engineering",
  "board": "Both",
  "semester": 7,
  "question": "Richter scale measures earthquake:",
  "options": [
   "duration",
   "depth only",
   "magnitude",
   "damage only"
  ],
  "correct_index": 2,
  "explanation": "Energy released at source.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-90",
  "department": "Civil",
  "subject": "Earthquake Engineering",
  "board": "Both",
  "semester": 7,
  "question": "Ductility in structures helps during earthquake by:",
  "options": [
   "increasing weight",
   "reducing height",
   "absorbing energy through deformation",
   "making rigid only"
  ],
  "correct_index": 2,
  "explanation": "Deform without collapse.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-91",
  "department": "Electrical",
  "subject": "Electric Vehicles",
  "board": "Both",
  "semester": 8,
  "question": "Main energy storage in modern EVs is:",
  "options": [
   "lithium-ion battery",
   "lead acid only",
   "fuel cell only",
   "supercapacitor only"
  ],
  "correct_index": 0,
  "explanation": "Li-ion gives high energy density.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-92",
  "department": "Electrical",
  "subject": "Electric Vehicles",
  "board": "Both",
  "semester": 8,
  "question": "Regenerative braking:",
  "options": [
   "wastes energy as heat only",
   "uses friction only",
   "charges from grid",
   "converts kinetic energy back to battery charge"
  ],
  "correct_index": 3,
  "explanation": "Motor acts as generator.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-93",
  "department": "Electrical",
  "subject": "Electrical Drives",
  "board": "Both",
  "semester": 6,
  "question": "Speed of DC shunt motor is controlled by varying:",
  "options": [
   "only frequency",
   "brush size",
   "armature voltage or field flux",
   "only load"
  ],
  "correct_index": 2,
  "explanation": "Voltage/flux control methods.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-94",
  "department": "Electrical",
  "subject": "Electrical Drives",
  "board": "Both",
  "semester": 6,
  "question": "VFD is used to control speed of:",
  "options": [
   "AC motors",
   "DC generators only",
   "transformers",
   "batteries"
  ],
  "correct_index": 0,
  "explanation": "Variable Frequency Drive.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-95",
  "department": "Electrical",
  "subject": "Electrical Machines I",
  "board": "Both",
  "semester": 3,
  "question": "In a DC generator, commutator converts:",
  "options": [
   "AC induced in armature to DC output",
   "DC to AC",
   "voltage to current",
   "speed to torque"
  ],
  "correct_index": 0,
  "explanation": "Commutator rectifies armature AC.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-96",
  "department": "Electrical",
  "subject": "Electrical Machines I",
  "board": "Both",
  "semester": 3,
  "question": "Transformer works on principle of:",
  "options": [
   "self induction only",
   "electrolysis",
   "photoelectric effect",
   "mutual induction"
  ],
  "correct_index": 3,
  "explanation": "Changing flux induces EMF in secondary.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-97",
  "department": "Electrical",
  "subject": "Electrical Machines II",
  "board": "Both",
  "semester": 4,
  "question": "Synchronous motor runs at:",
  "options": [
   "constant synchronous speed",
   "variable speed",
   "below synchronous always",
   "zero speed"
  ],
  "correct_index": 0,
  "explanation": "Speed locked to supply frequency.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-98",
  "department": "Electrical",
  "subject": "Electrical Machines II",
  "board": "Both",
  "semester": 4,
  "question": "Induction motor slip at standstill is:",
  "options": [
   "1",
   "0",
   "0.5",
   "infinite"
  ],
  "correct_index": 0,
  "explanation": "Rotor stationary, slip = 1.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-99",
  "department": "Electrical",
  "subject": "Electrical Measurements",
  "board": "Both",
  "semester": 3,
  "question": "A wattmeter measures:",
  "options": [
   "resistance",
   "frequency",
   "electric power",
   "energy only"
  ],
  "correct_index": 2,
  "explanation": "Wattmeter reads active power.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-100",
  "department": "Electrical",
  "subject": "Electrical Measurements",
  "board": "Both",
  "semester": 3,
  "question": "Megger is used to measure:",
  "options": [
   "power factor",
   "insulation resistance",
   "current",
   "voltage"
  ],
  "correct_index": 1,
  "explanation": "High resistance measurement.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-101",
  "department": "EXTC",
  "subject": "Electromagnetic Theory",
  "board": "Both",
  "semester": 4,
  "question": "Maxwell's equations describe:",
  "options": [
   "fluid flow",
   "heat transfer",
   "sound waves",
   "electric and magnetic fields"
  ],
  "correct_index": 3,
  "explanation": "They unify electricity and magnetism.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-102",
  "department": "EXTC",
  "subject": "Electromagnetic Theory",
  "board": "Both",
  "semester": 4,
  "question": "SI unit of magnetic flux density is:",
  "options": [
   "henry",
   "ampere",
   "tesla",
   "weber"
  ],
  "correct_index": 2,
  "explanation": "B is measured in tesla.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-103",
  "department": "EXTC",
  "subject": "Electronic Devices & Circuits",
  "board": "Both",
  "semester": 3,
  "question": "In an N-type semiconductor, majority carriers are:",
  "options": [
   "electrons",
   "holes",
   "protons",
   "neutrons"
  ],
  "correct_index": 0,
  "explanation": "Donor doping adds free electrons.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-104",
  "department": "EXTC",
  "subject": "Electronic Devices & Circuits",
  "board": "Both",
  "semester": 3,
  "question": "A Zener diode is mainly used as:",
  "options": [
   "voltage regulator",
   "amplifier",
   "oscillator",
   "rectifier only"
  ],
  "correct_index": 0,
  "explanation": "Zener breakdown gives stable voltage.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-105",
  "department": "EXTC",
  "subject": "Embedded Systems",
  "board": "Both",
  "semester": 6,
  "question": "An embedded system is designed for:",
  "options": [
   "web hosting",
   "a specific dedicated function",
   "general computing only",
   "gaming only"
  ],
  "correct_index": 1,
  "explanation": "Examples: washing machine controller.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-106",
  "department": "EXTC",
  "subject": "Embedded Systems",
  "board": "Both",
  "semester": 6,
  "question": "RTOS is used when:",
  "options": [
   "tasks must meet strict timing deadlines",
   "no timing matters",
   "only graphics needed",
   "offline printing"
  ],
  "correct_index": 0,
  "explanation": "Real-time OS guarantees response times.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-107",
  "department": "Electrical",
  "subject": "Energy Management",
  "board": "Both",
  "semester": 8,
  "question": "Energy audit helps to:",
  "options": [
   "measure voltage",
   "identify energy saving opportunities",
   "increase consumption",
   "design circuits"
  ],
  "correct_index": 1,
  "explanation": "Systematic energy review.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-108",
  "department": "Electrical",
  "subject": "Energy Management",
  "board": "Both",
  "semester": 8,
  "question": "Which load has poor power factor typically?",
  "options": [
   "Electric kettle",
   "Induction motor",
   "Resistive heater",
   "Incandescent lamp"
  ],
  "correct_index": 1,
  "explanation": "Motors draw lagging current.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-109",
  "department": "CSE",
  "subject": "Engineering Chemistry",
  "board": "Both",
  "semester": 1,
  "question": "pH of a neutral solution at 25°C is:",
  "options": [
   "0",
   "1",
   "14",
   "7"
  ],
  "correct_index": 3,
  "explanation": "Neutral water has [H+] = 10^-7, so pH = 7.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-110",
  "department": "CSE",
  "subject": "Engineering Chemistry",
  "board": "Both",
  "semester": 1,
  "question": "Hardness of water is mainly caused by salts of:",
  "options": [
   "iron only",
   "copper only",
   "calcium and magnesium",
   "sodium and potassium"
  ],
  "correct_index": 2,
  "explanation": "Ca2+ and Mg2+ salts cause hardness.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-111",
  "department": "CSE",
  "subject": "Engineering Graphics",
  "board": "Both",
  "semester": 2,
  "question": "In first-angle projection, the object is placed:",
  "options": [
   "between observer and plane",
   "behind the plane",
   "above the plane only",
   "inside the plane"
  ],
  "correct_index": 0,
  "explanation": "First angle: object between observer and projection plane.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-112",
  "department": "CSE",
  "subject": "Engineering Graphics",
  "board": "Both",
  "semester": 2,
  "question": "A line parallel to HP and perpendicular to VP appears in top view as:",
  "options": [
   "a circle",
   "an ellipse",
   "a point",
   "true length"
  ],
  "correct_index": 2,
  "explanation": "Its projection on HP collapses to a point.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-113",
  "department": "CSE",
  "subject": "Engineering Mathematics I",
  "board": "Both",
  "semester": 1,
  "question": "Derivative of sin(x) is:",
  "options": [
   "-cos(x)",
   "-sin(x)",
   "tan(x)",
   "cos(x)"
  ],
  "correct_index": 3,
  "explanation": "d/dx sin x = cos x.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-114",
  "department": "CSE",
  "subject": "Engineering Mathematics I",
  "board": "Both",
  "semester": 1,
  "question": "Limit of sin(x)/x as x tends to 0 is:",
  "options": [
   "infinity",
   "undefined",
   "1",
   "0"
  ],
  "correct_index": 2,
  "explanation": "Standard limit sin x / x -> 1.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-115",
  "department": "CSE",
  "subject": "Engineering Mathematics II",
  "board": "Both",
  "semester": 2,
  "question": "Integral of 1/x dx is:",
  "options": [
   "ln x + C",
   "1/x^2 + C",
   "x ln x + C",
   "e^x + C"
  ],
  "correct_index": 0,
  "explanation": "Derivative of ln x is 1/x.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-116",
  "department": "CSE",
  "subject": "Engineering Mathematics II",
  "board": "Both",
  "semester": 2,
  "question": "A matrix is singular when its determinant is:",
  "options": [
   "0",
   "1",
   "-1",
   "infinity"
  ],
  "correct_index": 0,
  "explanation": "Singular matrices have zero determinant and no inverse.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-117",
  "department": "CSE",
  "subject": "Engineering Physics",
  "board": "Both",
  "semester": 1,
  "question": "SI unit of electric charge is:",
  "options": [
   "volt",
   "ohm",
   "coulomb",
   "ampere"
  ],
  "correct_index": 2,
  "explanation": "Charge is measured in coulombs.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-118",
  "department": "CSE",
  "subject": "Engineering Physics",
  "board": "Both",
  "semester": 1,
  "question": "In interference, path difference for constructive interference is:",
  "options": [
   "nλ",
   "(n+1/2)λ",
   "λ/4",
   "zero only"
  ],
  "correct_index": 0,
  "explanation": "Waves add when path difference is a whole number of wavelengths.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-119",
  "department": "Civil",
  "subject": "Environmental Engineering",
  "board": "Both",
  "semester": 5,
  "question": "BOD indicates:",
  "options": [
   "water colour",
   "hardness",
   "turbidity only",
   "organic pollution load in water"
  ],
  "correct_index": 3,
  "explanation": "Biochemical Oxygen Demand.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-120",
  "department": "Civil",
  "subject": "Environmental Engineering",
  "board": "Both",
  "semester": 5,
  "question": "Primary treatment of sewage removes:",
  "options": [
   "dissolved salts",
   "bacteria fully",
   "chemicals fully",
   "suspended solids by screening/sedimentation"
  ],
  "correct_index": 3,
  "explanation": "Physical removal stage.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-121",
  "department": "Civil",
  "subject": "Estimation & Costing",
  "board": "Both",
  "semester": 8,
  "question": "Estimate is prepared to know:",
  "options": [
   "material colour",
   "probable cost of work before execution",
   "exact final bill only",
   "worker attendance"
  ],
  "correct_index": 1,
  "explanation": "Budget planning.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-122",
  "department": "Civil",
  "subject": "Estimation & Costing",
  "board": "Both",
  "semester": 8,
  "question": "Plinth area estimate is based on:",
  "options": [
   "built-up area at floor level",
   "volume",
   "number of rooms only",
   "height only"
  ],
  "correct_index": 0,
  "explanation": "Rate per sq m of plinth area.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-123",
  "department": "Electrical",
  "subject": "FACTS",
  "board": "Both",
  "semester": 8,
  "question": "FACTS devices are used to control:",
  "options": [
   "generation only",
   "distribution billing",
   "motor speed",
   "power flow and voltage in transmission"
  ],
  "correct_index": 3,
  "explanation": "Flexible AC Transmission Systems.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-124",
  "department": "Electrical",
  "subject": "FACTS",
  "board": "Both",
  "semester": 8,
  "question": "STATCOM is a FACTS device based on:",
  "options": [
   "capacitor only",
   "transformer only",
   "voltage source converter",
   "rotating machine"
  ],
  "correct_index": 2,
  "explanation": "Static synchronous compensator.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-125",
  "department": "Mechanical",
  "subject": "Finite Element Analysis",
  "board": "Both",
  "semester": 6,
  "question": "FEA divides a body into small elements connected at:",
  "options": [
   "surfaces only",
   "centres only",
   "nodes",
   "edges only"
  ],
  "correct_index": 2,
  "explanation": "Mesh of elements and nodes.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-126",
  "department": "Mechanical",
  "subject": "Finite Element Analysis",
  "board": "Both",
  "semester": 6,
  "question": "FEA is mainly used to predict:",
  "options": [
   "market price",
   "material colour",
   "machine speed",
   "stress, deformation and temperature"
  ],
  "correct_index": 3,
  "explanation": "Numerical simulation method.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-127",
  "department": "Mechanical",
  "subject": "Fluid Mechanics",
  "board": "Both",
  "semester": 3,
  "question": "Bernoulli's equation is based on conservation of:",
  "options": [
   "energy",
   "mass only",
   "momentum only",
   "viscosity"
  ],
  "correct_index": 0,
  "explanation": "For steady incompressible flow.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-128",
  "department": "Mechanical",
  "subject": "Fluid Mechanics",
  "board": "Both",
  "semester": 3,
  "question": "Reynolds number indicates ratio of inertial force to:",
  "options": [
   "surface tension",
   "viscous force",
   "gravity force",
   "pressure force"
  ],
  "correct_index": 1,
  "explanation": "Re decides laminar/turbulent flow.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-129",
  "department": "Civil",
  "subject": "Foundation Engineering",
  "board": "Both",
  "semester": 6,
  "question": "Pile foundation is used when:",
  "options": [
   "building is small",
   "water table is low only",
   "surface soil is weak",
   "soil is very strong"
  ],
  "correct_index": 2,
  "explanation": "Load transferred to deep strata.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-130",
  "department": "Civil",
  "subject": "Foundation Engineering",
  "board": "Both",
  "semester": 6,
  "question": "Settlement of foundation should be:",
  "options": [
   "uneven",
   "uniform to avoid cracks",
   "maximum",
   "zero always"
  ],
  "correct_index": 1,
  "explanation": "Differential settlement damages structure.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-131",
  "department": "Civil",
  "subject": "GIS & Remote Sensing",
  "board": "Both",
  "semester": 6,
  "question": "GIS stands for:",
  "options": [
   "Ground Imaging Satellite",
   "Geological Inspection System",
   "Geographic Information System",
   "Global Internet Service"
  ],
  "correct_index": 2,
  "explanation": "Maps + spatial data analysis.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-132",
  "department": "Civil",
  "subject": "GIS & Remote Sensing",
  "board": "Both",
  "semester": 6,
  "question": "Remote sensing collects data:",
  "options": [
   "by digging",
   "by manual survey only",
   "through wires",
   "without physical contact, via satellites/aircraft"
  ],
  "correct_index": 3,
  "explanation": "Sensors capture reflected energy.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-133",
  "department": "AIML",
  "subject": "Generative AI",
  "board": "Both",
  "semester": 8,
  "question": "A large language model is trained mainly to:",
  "options": [
   "predict the next token",
   "sort numbers",
   "compress images",
   "route packets"
  ],
  "correct_index": 0,
  "explanation": "Next-token prediction builds language ability.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-134",
  "department": "AIML",
  "subject": "Generative AI",
  "board": "Both",
  "semester": 8,
  "question": "GANs consist of a generator and a:",
  "options": [
   "discriminator",
   "classifier only",
   "database",
   "compiler"
  ],
  "correct_index": 0,
  "explanation": "Discriminator judges real vs generated.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-135",
  "department": "Civil",
  "subject": "Geotechnical Engineering",
  "board": "Both",
  "semester": 4,
  "question": "Soil bearing capacity means:",
  "options": [
   "maximum pressure soil can support safely",
   "soil colour",
   "water content",
   "density only"
  ],
  "correct_index": 0,
  "explanation": "Foundation design parameter.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-136",
  "department": "Civil",
  "subject": "Geotechnical Engineering",
  "board": "Both",
  "semester": 4,
  "question": "Atterberg limits describe soil:",
  "options": [
   "strength only",
   "permeability only",
   "colour",
   "consistency at different water contents"
  ],
  "correct_index": 3,
  "explanation": "Liquid/plastic limits.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-137",
  "department": "Civil",
  "subject": "Green Buildings",
  "board": "Both",
  "semester": 8,
  "question": "Green building mainly aims to:",
  "options": [
   "raise cost only",
   "reduce environmental impact and energy use",
   "increase glass area only",
   "use more cement"
  ],
  "correct_index": 1,
  "explanation": "Sustainable design.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-138",
  "department": "Civil",
  "subject": "Green Buildings",
  "board": "Both",
  "semester": 8,
  "question": "Which helps passive cooling?",
  "options": [
   "Sealed windows",
   "More lights",
   "Proper ventilation and shading",
   "Dark roof"
  ],
  "correct_index": 2,
  "explanation": "Natural airflow reduces AC load.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-139",
  "department": "Chemical",
  "subject": "Green Chemistry",
  "board": "Both",
  "semester": 8,
  "question": "Green chemistry aims to:",
  "options": [
   "increase waste",
   "avoid recycling",
   "reduce hazardous substances in chemical processes",
   "use more solvents"
  ],
  "correct_index": 2,
  "explanation": "Safer, sustainable chemistry.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-140",
  "department": "Chemical",
  "subject": "Green Chemistry",
  "board": "Both",
  "semester": 8,
  "question": "Atom economy is high when:",
  "options": [
   "much waste forms",
   "yield is low",
   "solvent is toxic",
   "most reactant atoms end in product"
  ],
  "correct_index": 3,
  "explanation": "Efficient use of atoms.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-141",
  "department": "Mechanical",
  "subject": "Heat Transfer",
  "board": "Both",
  "semester": 4,
  "question": "Heat transfer by electromagnetic waves is:",
  "options": [
   "radiation",
   "conduction",
   "convection",
   "diffusion"
  ],
  "correct_index": 0,
  "explanation": "Radiation needs no medium.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-142",
  "department": "Mechanical",
  "subject": "Heat Transfer",
  "board": "Both",
  "semester": 4,
  "question": "Fourier's law relates heat conduction to:",
  "options": [
   "pressure gradient",
   "velocity",
   "density only",
   "temperature gradient"
  ],
  "correct_index": 3,
  "explanation": "q = -k dT/dx.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-143",
  "department": "Electrical",
  "subject": "High Voltage Engineering",
  "board": "Both",
  "semester": 7,
  "question": "Dielectric strength is maximum electric field a material can withstand without:",
  "options": [
   "heating",
   "melting",
   "charging",
   "breakdown"
  ],
  "correct_index": 3,
  "explanation": "Beyond it, insulation fails.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-144",
  "department": "Electrical",
  "subject": "High Voltage Engineering",
  "board": "Both",
  "semester": 7,
  "question": "Lightning arrestor protects equipment from:",
  "options": [
   "overload only",
   "short circuit only",
   "low voltage",
   "surge overvoltages"
  ],
  "correct_index": 3,
  "explanation": "It diverts surges to earth.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-145",
  "department": "Civil",
  "subject": "Hydrology",
  "board": "Both",
  "semester": 5,
  "question": "Hydrological cycle is driven mainly by:",
  "options": [
   "solar energy",
   "wind only",
   "gravity only",
   "tides only"
  ],
  "correct_index": 0,
  "explanation": "Evaporation powered by sun.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-146",
  "department": "Civil",
  "subject": "Hydrology",
  "board": "Both",
  "semester": 5,
  "question": "Runoff is water that:",
  "options": [
   "infiltrates fully",
   "freezes",
   "flows over land surface",
   "evaporates"
  ],
  "correct_index": 2,
  "explanation": "Surface flow to streams.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-147",
  "department": "Mechanical",
  "subject": "IC Engines",
  "board": "Both",
  "semester": 5,
  "question": "In a four-stroke engine, power stroke occurs once every:",
  "options": [
   "one revolution",
   "four revolutions",
   "half revolution",
   "two revolutions of crankshaft"
  ],
  "correct_index": 3,
  "explanation": "Four strokes = two revolutions.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-148",
  "department": "Mechanical",
  "subject": "IC Engines",
  "board": "Both",
  "semester": 5,
  "question": "Diesel engine ignites fuel by:",
  "options": [
   "carburettor",
   "compression heat",
   "spark plug",
   "glow plug only"
  ],
  "correct_index": 1,
  "explanation": "High compression raises air temperature.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-149",
  "department": "EXTC",
  "subject": "Image Processing",
  "board": "Both",
  "semester": 7,
  "question": "Histogram equalisation improves image:",
  "options": [
   "file format",
   "colour depth only",
   "contrast",
   "resolution"
  ],
  "correct_index": 2,
  "explanation": "It spreads intensity values.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-150",
  "department": "EXTC",
  "subject": "Image Processing",
  "board": "Both",
  "semester": 7,
  "question": "Median filter is best for removing:",
  "options": [
   "blur",
   "brightness",
   "colour",
   "salt-and-pepper noise"
  ],
  "correct_index": 3,
  "explanation": "Median rejects impulse noise.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-151",
  "department": "EXTC",
  "subject": "Industrial Automation",
  "board": "Both",
  "semester": 8,
  "question": "PLC stands for:",
  "options": [
   "Power Line Carrier",
   "Process Level Computer",
   "Programmable Load Circuit",
   "Programmable Logic Controller"
  ],
  "correct_index": 3,
  "explanation": "PLCs control industrial machines.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-152",
  "department": "EXTC",
  "subject": "Industrial Automation",
  "board": "Both",
  "semester": 8,
  "question": "SCADA is used for:",
  "options": [
   "power generation only",
   "supervisory control and data acquisition",
   "circuit design",
   "signal amplification"
  ],
  "correct_index": 1,
  "explanation": "It monitors and controls plants.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-153",
  "department": "Mechanical",
  "subject": "Industrial Engineering",
  "board": "Both",
  "semester": 7,
  "question": "Work study aims to improve:",
  "options": [
   "worker wages only",
   "productivity by better methods",
   "product price only",
   "machine colour"
  ],
  "correct_index": 1,
  "explanation": "Method + time study.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-154",
  "department": "Mechanical",
  "subject": "Industrial Engineering",
  "board": "Both",
  "semester": 7,
  "question": "Break-even point is where:",
  "options": [
   "total revenue equals total cost",
   "profit is maximum",
   "sales are zero",
   "cost is zero"
  ],
  "correct_index": 0,
  "explanation": "No profit, no loss.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-155",
  "department": "Chemical",
  "subject": "Industrial Management",
  "board": "Both",
  "semester": 8,
  "question": "Scientific management was proposed by:",
  "options": [
   "Deming only",
   "F. W. Taylor",
   "Henry Fayol only",
   "Maslow"
  ],
  "correct_index": 1,
  "explanation": "Taylorism: efficiency studies.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-156",
  "department": "Chemical",
  "subject": "Industrial Management",
  "board": "Both",
  "semester": 8,
  "question": "Inventory control balances:",
  "options": [
   "stock availability and holding cost",
   "sales and profit only",
   "quality and price",
   "labour and machines"
  ],
  "correct_index": 0,
  "explanation": "Avoid stockout and excess.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-157",
  "department": "CSE",
  "subject": "Information Security",
  "board": "Both",
  "semester": 6,
  "question": "Which attack floods a system with traffic to make it unavailable?",
  "options": [
   "Man in the middle",
   "DoS attack",
   "Phishing",
   "SQL injection"
  ],
  "correct_index": 1,
  "explanation": "Denial of Service exhausts resources.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-158",
  "department": "CSE",
  "subject": "Information Security",
  "board": "Both",
  "semester": 6,
  "question": "Encryption with a public key and decryption with a private key is:",
  "options": [
   "asymmetric encryption",
   "symmetric encryption",
   "hashing",
   "encoding"
  ],
  "correct_index": 0,
  "explanation": "RSA is an asymmetric scheme.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-159",
  "department": "CSE",
  "subject": "Internet of Things",
  "board": "Both",
  "semester": 7,
  "question": "MQTT is mainly used in IoT because it is:",
  "options": [
   "a database",
   "a programming language",
   "a display protocol",
   "lightweight publish-subscribe protocol"
  ],
  "correct_index": 3,
  "explanation": "MQTT suits low-bandwidth devices.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-160",
  "department": "CSE",
  "subject": "Internet of Things",
  "board": "Both",
  "semester": 7,
  "question": "A sensor in IoT does what?",
  "options": [
   "compiles code",
   "collects physical data",
   "stores websites",
   "prints documents"
  ],
  "correct_index": 1,
  "explanation": "Sensors measure temperature, motion, etc.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-161",
  "department": "AIML",
  "subject": "MLOps",
  "board": "Both",
  "semester": 8,
  "question": "MLOps mainly focuses on:",
  "options": [
   "deploying and monitoring ML models in production",
   "writing maths proofs",
   "designing logos",
   "manual testing only"
  ],
  "correct_index": 0,
  "explanation": "It brings DevOps practices to ML.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-162",
  "department": "AIML",
  "subject": "MLOps",
  "board": "Both",
  "semester": 8,
  "question": "Model drift means:",
  "options": [
   "training stops",
   "accuracy becomes 100%",
   "model performance degrades as data changes over time",
   "model file moves"
  ],
  "correct_index": 2,
  "explanation": "Changing data distributions hurt models.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-163",
  "department": "Mechanical",
  "subject": "Machine Drawing",
  "board": "Both",
  "semester": 4,
  "question": "Sectional view is used to show:",
  "options": [
   "outer colour",
   "material cost",
   "weight",
   "internal details of object"
  ],
  "correct_index": 3,
  "explanation": "Cutting plane reveals inside features.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-164",
  "department": "Mechanical",
  "subject": "Machine Drawing",
  "board": "Both",
  "semester": 4,
  "question": "Thread pitch is distance between:",
  "options": [
   "shaft ends",
   "adjacent thread crests",
   "two bolts",
   "nut faces"
  ],
  "correct_index": 1,
  "explanation": "Axial distance per thread.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-165",
  "department": "CSE",
  "subject": "Machine Learning",
  "board": "Both",
  "semester": 6,
  "question": "Which is a supervised learning task?",
  "options": [
   "Dimensionality reduction only",
   "Association rules",
   "Classification",
   "Clustering"
  ],
  "correct_index": 2,
  "explanation": "Classification learns from labelled data.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-166",
  "department": "CSE",
  "subject": "Machine Learning",
  "board": "Both",
  "semester": 6,
  "question": "Overfitting means the model:",
  "options": [
   "has no parameters",
   "trains too fast",
   "fits training data too closely and generalises poorly",
   "underfits training data"
  ],
  "correct_index": 2,
  "explanation": "Overfit models memorise noise.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-167",
  "department": "Mechanical",
  "subject": "Maintenance Engineering",
  "board": "Both",
  "semester": 8,
  "question": "Preventive maintenance is done:",
  "options": [
   "never",
   "only during holidays",
   "before failure at planned intervals",
   "after breakdown only"
  ],
  "correct_index": 2,
  "explanation": "Avoids unexpected breakdowns.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-168",
  "department": "Mechanical",
  "subject": "Maintenance Engineering",
  "board": "Both",
  "semester": 8,
  "question": "MTBF stands for:",
  "options": [
   "Maximum Time Before Fix",
   "Mean Tool Breaking Factor",
   "Machine Total Breakdown Frequency",
   "Mean Time Between Failures"
  ],
  "correct_index": 3,
  "explanation": "Reliability measure.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-169",
  "department": "Mechanical",
  "subject": "Manufacturing Processes",
  "board": "Both",
  "semester": 3,
  "question": "Casting process involves:",
  "options": [
   "joining by welding",
   "forming by hammering",
   "pouring molten metal into mould",
   "cutting metal"
  ],
  "correct_index": 2,
  "explanation": "Solidification gives shape.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-170",
  "department": "Mechanical",
  "subject": "Manufacturing Processes",
  "board": "Both",
  "semester": 3,
  "question": "Which is a metal joining process?",
  "options": [
   "Turning",
   "Milling",
   "Drilling",
   "Welding"
  ],
  "correct_index": 3,
  "explanation": "Welding fuses parts together.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-171",
  "department": "Chemical",
  "subject": "Mass Transfer I",
  "board": "Both",
  "semester": 4,
  "question": "Diffusion is movement of molecules from:",
  "options": [
   "solid to gas only",
   "high to low concentration",
   "low to high concentration",
   "hot to cold only"
  ],
  "correct_index": 1,
  "explanation": "Concentration gradient drives it.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-172",
  "department": "Chemical",
  "subject": "Mass Transfer I",
  "board": "Both",
  "semester": 4,
  "question": "Distillation separates components based on difference in:",
  "options": [
   "viscosity only",
   "volatility/boiling point",
   "density only",
   "colour"
  ],
  "correct_index": 1,
  "explanation": "More volatile vaporises first.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-173",
  "department": "Chemical",
  "subject": "Mass Transfer II",
  "board": "Both",
  "semester": 5,
  "question": "Absorption removes a gas component by dissolving it in:",
  "options": [
   "another gas",
   "vacuum",
   "liquid solvent",
   "solid only"
  ],
  "correct_index": 2,
  "explanation": "Gas absorption into liquid.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-174",
  "department": "Chemical",
  "subject": "Mass Transfer II",
  "board": "Both",
  "semester": 5,
  "question": "Drying removes which component from solid?",
  "options": [
   "Moisture",
   "Salt",
   "Colour",
   "Heat only"
  ],
  "correct_index": 0,
  "explanation": "Moisture evaporation.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-175",
  "department": "Mechanical",
  "subject": "Material Science",
  "board": "Both",
  "semester": 4,
  "question": "Which material is a good electrical conductor?",
  "options": [
   "Rubber",
   "Glass",
   "Wood",
   "Copper"
  ],
  "correct_index": 3,
  "explanation": "Copper has low resistivity.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-176",
  "department": "Mechanical",
  "subject": "Material Science",
  "board": "Both",
  "semester": 4,
  "question": "Hardness of a material means resistance to:",
  "options": [
   "corrosion",
   "heat",
   "indentation/scratching",
   "tension only"
  ],
  "correct_index": 2,
  "explanation": "Hard materials resist surface deformation.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-177",
  "department": "Chemical",
  "subject": "Mechanical Operations",
  "board": "Both",
  "semester": 4,
  "question": "Size reduction equipment example is:",
  "options": [
   "heat exchanger",
   "reactor",
   "ball mill",
   "distillation column"
  ],
  "correct_index": 2,
  "explanation": "Grinding reduces particle size.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-178",
  "department": "Chemical",
  "subject": "Mechanical Operations",
  "board": "Both",
  "semester": 4,
  "question": "Filtration separates solids from liquid using:",
  "options": [
   "porous medium",
   "heat",
   "magnet only",
   "gravity only"
  ],
  "correct_index": 0,
  "explanation": "Filter cloth retains solids.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-179",
  "department": "Mechanical",
  "subject": "Mechatronics",
  "board": "Both",
  "semester": 6,
  "question": "Mechatronics combines mechanical, electronics and:",
  "options": [
   "computer control",
   "chemistry",
   "civil design",
   "textiles"
  ],
  "correct_index": 0,
  "explanation": "Integrated smart systems.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-180",
  "department": "Mechanical",
  "subject": "Mechatronics",
  "board": "Both",
  "semester": 6,
  "question": "A stepper motor moves in:",
  "options": [
   "discrete angular steps",
   "continuous unlimited speed only",
   "linear motion only",
   "random motion"
  ],
  "correct_index": 0,
  "explanation": "Precise position control.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-181",
  "department": "EXTC",
  "subject": "Microcontrollers",
  "board": "Both",
  "semester": 5,
  "question": "8051 microcontroller has on-chip RAM of:",
  "options": [
   "1 MB",
   "64 KB",
   "128 bytes",
   "4 KB"
  ],
  "correct_index": 2,
  "explanation": "Classic 8051 has 128 bytes internal RAM.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-182",
  "department": "EXTC",
  "subject": "Microcontrollers",
  "board": "Both",
  "semester": 5,
  "question": "A microcontroller differs from microprocessor by having:",
  "options": [
   "no memory",
   "no I/O",
   "CPU, memory and I/O on one chip",
   "only CPU"
  ],
  "correct_index": 2,
  "explanation": "It is a complete system on chip.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-183",
  "department": "EXTC",
  "subject": "Microprocessors",
  "board": "Both",
  "semester": 4,
  "question": "8085 microprocessor has data bus width of:",
  "options": [
   "32 bits",
   "8 bits",
   "16 bits",
   "4 bits"
  ],
  "correct_index": 1,
  "explanation": "8085 is an 8-bit processor.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-184",
  "department": "EXTC",
  "subject": "Microprocessors",
  "board": "Both",
  "semester": 4,
  "question": "Program counter stores:",
  "options": [
   "address of next instruction",
   "data value",
   "stack top",
   "flag status"
  ],
  "correct_index": 0,
  "explanation": "PC points to next instruction.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-185",
  "department": "CSE",
  "subject": "Mobile App Development",
  "board": "Both",
  "semester": 6,
  "question": "Android apps are commonly written in:",
  "options": [
   "PHP",
   "Ruby only",
   "COBOL",
   "Kotlin or Java"
  ],
  "correct_index": 3,
  "explanation": "Kotlin is Google's preferred Android language.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-186",
  "department": "CSE",
  "subject": "Mobile App Development",
  "board": "Both",
  "semester": 6,
  "question": "An Activity in Android represents:",
  "options": [
   "a single screen with UI",
   "a database",
   "a background thread only",
   "a network call"
  ],
  "correct_index": 0,
  "explanation": "Activities are UI screens.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-187",
  "department": "CSE",
  "subject": "Natural Language Processing",
  "board": "Both",
  "semester": 8,
  "question": "Tokenisation in NLP means:",
  "options": [
   "translating text",
   "compressing files",
   "splitting text into words or pieces",
   "encrypting text"
  ],
  "correct_index": 2,
  "explanation": "Tokens are the units models process.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-188",
  "department": "CSE",
  "subject": "Natural Language Processing",
  "board": "Both",
  "semester": 8,
  "question": "Sentiment analysis determines:",
  "options": [
   "word count",
   "language of code",
   "positive, negative or neutral opinion in text",
   "grammar errors only"
  ],
  "correct_index": 2,
  "explanation": "It classifies opinion/emotion.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-189",
  "department": "EXTC",
  "subject": "Network Theory",
  "board": "Both",
  "semester": 3,
  "question": "Kirchhoff's current law is based on conservation of:",
  "options": [
   "momentum",
   "flux",
   "charge",
   "energy"
  ],
  "correct_index": 2,
  "explanation": "Currents entering a node sum to zero.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-190",
  "department": "EXTC",
  "subject": "Network Theory",
  "board": "Both",
  "semester": 3,
  "question": "Thevenin equivalent consists of a voltage source in series with:",
  "options": [
   "current source",
   "inductor only",
   "equivalent resistance",
   "capacitor only"
  ],
  "correct_index": 2,
  "explanation": "Vth in series with Rth.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-191",
  "department": "CSE",
  "subject": "OOP with Java",
  "board": "Both",
  "semester": 3,
  "question": "Which keyword prevents a class from being inherited in Java?",
  "options": [
   "final",
   "static",
   "abstract",
   "private"
  ],
  "correct_index": 0,
  "explanation": "A final class cannot be extended.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-192",
  "department": "CSE",
  "subject": "OOP with Java",
  "board": "Both",
  "semester": 3,
  "question": "Method overloading is decided at:",
  "options": [
   "compile time",
   "runtime",
   "class loading",
   "garbage collection"
  ],
  "correct_index": 0,
  "explanation": "Compiler selects overload by argument types.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-193",
  "department": "CSE",
  "subject": "Operating Systems",
  "board": "Both",
  "semester": 4,
  "question": "Which scheduling algorithm can cause starvation of long processes?",
  "options": [
   "Round Robin",
   "FCFS",
   "Multilevel feedback",
   "Shortest Job First"
  ],
  "correct_index": 3,
  "explanation": "SJF keeps postponing long jobs if short jobs keep arriving.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-194",
  "department": "CSE",
  "subject": "Operating Systems",
  "board": "Both",
  "semester": 4,
  "question": "A deadlock needs mutual exclusion, hold and wait, no preemption and:",
  "options": [
   "circular wait",
   "paging",
   "thrashing",
   "spooling"
  ],
  "correct_index": 0,
  "explanation": "These are the four Coffman conditions.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-195",
  "department": "EXTC",
  "subject": "Optical Communication",
  "board": "Both",
  "semester": 6,
  "question": "Optical fibre communication uses which phenomenon?",
  "options": [
   "polarisation only",
   "total internal reflection",
   "diffraction only",
   "refraction only"
  ],
  "correct_index": 1,
  "explanation": "Light reflects inside fibre core.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-196",
  "department": "EXTC",
  "subject": "Optical Communication",
  "board": "Both",
  "semester": 6,
  "question": "Main advantage of optical fibre is:",
  "options": [
   "cheap connectors",
   "wireless operation",
   "no installation",
   "very high bandwidth and low loss"
  ],
  "correct_index": 3,
  "explanation": "It carries huge data over long distance.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-197",
  "department": "Chemical",
  "subject": "Petrochemical Technology",
  "board": "Both",
  "semester": 6,
  "question": "Crude oil refining first step is:",
  "options": [
   "polymerisation",
   "fermentation",
   "distillation into fractions",
   "cracking only"
  ],
  "correct_index": 2,
  "explanation": "Atmospheric distillation separates cuts.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-198",
  "department": "Chemical",
  "subject": "Petrochemical Technology",
  "board": "Both",
  "semester": 6,
  "question": "Ethylene is a key feedstock for making:",
  "options": [
   "cement",
   "glass",
   "polyethylene plastic",
   "steel"
  ],
  "correct_index": 2,
  "explanation": "Polymerisation monomer.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-199",
  "department": "Chemical",
  "subject": "Polymer Technology",
  "board": "Both",
  "semester": 7,
  "question": "Polymerisation joins monomers to form:",
  "options": [
   "salts",
   "metals",
   "gases",
   "long chain polymers"
  ],
  "correct_index": 3,
  "explanation": "Chain growth reaction.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-200",
  "department": "Chemical",
  "subject": "Polymer Technology",
  "board": "Both",
  "semester": 7,
  "question": "Thermoplastics on heating:",
  "options": [
   "harden permanently",
   "burn instantly",
   "dissolve in water",
   "soften and can be remoulded"
  ],
  "correct_index": 3,
  "explanation": "Reversible softening.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-201",
  "department": "Electrical",
  "subject": "Power Electronics",
  "board": "Both",
  "semester": 5,
  "question": "SCR is a:",
  "options": [
   "transistor only",
   "diode only",
   "relay",
   "thyristor device"
  ],
  "correct_index": 3,
  "explanation": "Silicon Controlled Rectifier.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-202",
  "department": "Electrical",
  "subject": "Power Electronics",
  "board": "Both",
  "semester": 5,
  "question": "An inverter converts:",
  "options": [
   "DC to AC",
   "AC to DC",
   "AC to AC only",
   "DC to DC only"
  ],
  "correct_index": 0,
  "explanation": "Inverters produce AC from DC.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-203",
  "department": "Electrical",
  "subject": "Power System Operation",
  "board": "Both",
  "semester": 7,
  "question": "Economic load dispatch minimises:",
  "options": [
   "frequency only",
   "total generation cost",
   "transmission loss only",
   "voltage"
  ],
  "correct_index": 1,
  "explanation": "Shares load for least cost.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-204",
  "department": "Electrical",
  "subject": "Power System Operation",
  "board": "Both",
  "semester": 7,
  "question": "Frequency of power system mainly depends on balance between:",
  "options": [
   "tap position",
   "generation and load demand",
   "voltage and current",
   "resistance and reactance"
  ],
  "correct_index": 1,
  "explanation": "Mismatch changes frequency.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-205",
  "department": "Electrical",
  "subject": "Power Systems I",
  "board": "Both",
  "semester": 4,
  "question": "Power factor is ratio of:",
  "options": [
   "active power to apparent power",
   "reactive to active",
   "voltage to current",
   "energy to time"
  ],
  "correct_index": 0,
  "explanation": "pf = P/S = cos phi.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-206",
  "department": "Electrical",
  "subject": "Power Systems I",
  "board": "Both",
  "semester": 4,
  "question": "Which is used to improve power factor?",
  "options": [
   "Transformer only",
   "Capacitor bank",
   "Inductor bank only",
   "Resistor"
  ],
  "correct_index": 1,
  "explanation": "Capacitors supply reactive power locally.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-207",
  "department": "Electrical",
  "subject": "Power Systems II",
  "board": "Both",
  "semester": 5,
  "question": "Load flow study determines:",
  "options": [
   "insulation level",
   "tower height",
   "bus voltages and power flows",
   "fault currents only"
  ],
  "correct_index": 2,
  "explanation": "Power flow solves network equations.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-208",
  "department": "Electrical",
  "subject": "Power Systems II",
  "board": "Both",
  "semester": 5,
  "question": "Corona discharge occurs mainly due to:",
  "options": [
   "DC supply only",
   "underground cables",
   "high electric field around conductor",
   "low voltage"
  ],
  "correct_index": 2,
  "explanation": "Ionisation of air around conductors.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-209",
  "department": "AIML",
  "subject": "Probability & Statistics",
  "board": "Both",
  "semester": 3,
  "question": "Probability of an impossible event is:",
  "options": [
   "-1",
   "0",
   "1",
   "0.5"
  ],
  "correct_index": 1,
  "explanation": "Impossible events have probability zero.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-210",
  "department": "AIML",
  "subject": "Probability & Statistics",
  "board": "Both",
  "semester": 3,
  "question": "Mean of 2, 4, 6 is:",
  "options": [
   "6",
   "4",
   "3",
   "5"
  ],
  "correct_index": 1,
  "explanation": "(2+4+6)/3 = 4.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-211",
  "department": "Chemical",
  "subject": "Process Control",
  "board": "Both",
  "semester": 5,
  "question": "Feedback control acts based on:",
  "options": [
   "manual guess",
   "measured output error",
   "disturbance only",
   "set point only"
  ],
  "correct_index": 1,
  "explanation": "Compares output with set point.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-212",
  "department": "Chemical",
  "subject": "Process Control",
  "board": "Both",
  "semester": 5,
  "question": "PID controller uses proportional, integral and:",
  "options": [
   "derivative action",
   "delay action",
   "digital action only",
   "direct action"
  ],
  "correct_index": 0,
  "explanation": "Three control modes.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-213",
  "department": "Chemical",
  "subject": "Process Equipment Design",
  "board": "Both",
  "semester": 6,
  "question": "Pressure vessel design mainly considers:",
  "options": [
   "height only",
   "internal pressure and material strength",
   "colour",
   "weight only"
  ],
  "correct_index": 1,
  "explanation": "Code-based thickness calculation.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-214",
  "department": "Chemical",
  "subject": "Process Equipment Design",
  "board": "Both",
  "semester": 6,
  "question": "Heat exchanger is designed to transfer heat between:",
  "options": [
   "two fluids",
   "solid and gas only",
   "electricity and heat",
   "sound and heat"
  ],
  "correct_index": 0,
  "explanation": "Shell-and-tube common.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-215",
  "department": "Chemical",
  "subject": "Process Optimization",
  "board": "Both",
  "semester": 8,
  "question": "Optimisation aims to find conditions giving:",
  "options": [
   "maximum waste",
   "zero production",
   "best objective like minimum cost or maximum profit",
   "any random result"
  ],
  "correct_index": 2,
  "explanation": "Mathematical best solution.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-216",
  "department": "Chemical",
  "subject": "Process Optimization",
  "board": "Both",
  "semester": 8,
  "question": "Constraint in optimisation is:",
  "options": [
   "limit that must be satisfied",
   "objective function",
   "variable only",
   "result"
  ],
  "correct_index": 0,
  "explanation": "e.g. temperature <= limit.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-217",
  "department": "Chemical",
  "subject": "Process Safety",
  "board": "Both",
  "semester": 7,
  "question": "PPE stands for:",
  "options": [
   "Plant Performance Evaluation",
   "Personal Protective Equipment",
   "Process Plant Engineering",
   "Pressure Protection Equipment"
  ],
  "correct_index": 1,
  "explanation": "Gloves, helmet, goggles etc.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-218",
  "department": "Chemical",
  "subject": "Process Safety",
  "board": "Both",
  "semester": 7,
  "question": "MSDS provides information about:",
  "options": [
   "plant layout",
   "salary",
   "chemical hazards and safe handling",
   "market price"
  ],
  "correct_index": 2,
  "explanation": "Material Safety Data Sheet.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-219",
  "department": "Mechanical",
  "subject": "Production Technology",
  "board": "Both",
  "semester": 5,
  "question": "CNC stands for:",
  "options": [
   "Control Number Code",
   "Computer Numerical Control",
   "Central Network Control",
   "Computerised Natural Cutting"
  ],
  "correct_index": 1,
  "explanation": "Computer-controlled machine tools.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-220",
  "department": "Mechanical",
  "subject": "Production Technology",
  "board": "Both",
  "semester": 5,
  "question": "Tool life decreases when cutting speed:",
  "options": [
   "increases",
   "decreases",
   "stays same",
   "is zero"
  ],
  "correct_index": 0,
  "explanation": "Higher speed wears tool faster.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-221",
  "department": "CSE",
  "subject": "Programming for Problem Solving",
  "board": "Both",
  "semester": 1,
  "question": "Which is a loop structure in C?",
  "options": [
   "if",
   "switch",
   "goto label only",
   "for"
  ],
  "correct_index": 3,
  "explanation": "for, while and do-while are loops.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-222",
  "department": "CSE",
  "subject": "Programming for Problem Solving",
  "board": "Both",
  "semester": 1,
  "question": "An algorithm is best described as:",
  "options": [
   "a type of memory",
   "step-by-step procedure to solve a problem",
   "a programming language",
   "computer hardware"
  ],
  "correct_index": 1,
  "explanation": "Algorithms are finite ordered steps.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-223",
  "department": "Mechanical",
  "subject": "Project Management",
  "board": "Both",
  "semester": 8,
  "question": "Critical path in a project is:",
  "options": [
   "shortest path",
   "cheapest path",
   "path with most workers",
   "longest path determining project duration"
  ],
  "correct_index": 3,
  "explanation": "Delays on it delay project.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-224",
  "department": "Mechanical",
  "subject": "Project Management",
  "board": "Both",
  "semester": 8,
  "question": "PERT is used for:",
  "options": [
   "quality control",
   "inventory",
   "accounting",
   "project scheduling with uncertain times"
  ],
  "correct_index": 3,
  "explanation": "Program Evaluation and Review Technique.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-225",
  "department": "AIML",
  "subject": "Python Programming",
  "board": "Both",
  "semester": 3,
  "question": "What does len([1,2,3]) return?",
  "options": [
   "4",
   "Error",
   "3",
   "2"
  ],
  "correct_index": 2,
  "explanation": "The list has three elements.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-226",
  "department": "AIML",
  "subject": "Python Programming",
  "board": "Both",
  "semester": 3,
  "question": "Which Python type is immutable?",
  "options": [
   "list",
   "dict",
   "set",
   "tuple"
  ],
  "correct_index": 3,
  "explanation": "Tuples cannot be changed after creation.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-227",
  "department": "Mechanical",
  "subject": "Quality Management",
  "board": "Both",
  "semester": 7,
  "question": "Six Sigma aims to reduce:",
  "options": [
   "machines",
   "defects in processes",
   "production speed",
   "workers"
  ],
  "correct_index": 1,
  "explanation": "Near defect-free quality.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-228",
  "department": "Mechanical",
  "subject": "Quality Management",
  "board": "Both",
  "semester": 7,
  "question": "Pareto chart helps identify:",
  "options": [
   "correlation",
   "most important causes of problems",
   "average value",
   "trend only"
  ],
  "correct_index": 1,
  "explanation": "80/20 principle.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-229",
  "department": "Civil",
  "subject": "RCC Design",
  "board": "Both",
  "semester": 5,
  "question": "In RCC, steel is provided mainly to resist:",
  "options": [
   "shear only",
   "temperature only",
   "tensile stresses",
   "compressive stresses only"
  ],
  "correct_index": 2,
  "explanation": "Concrete weak in tension.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-230",
  "department": "Civil",
  "subject": "RCC Design",
  "board": "Both",
  "semester": 5,
  "question": "Neutral axis in a beam separates:",
  "options": [
   "shear zones",
   "supports",
   "compression and tension zones",
   "top and bottom faces"
  ],
  "correct_index": 2,
  "explanation": "Stress zero at neutral axis.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-231",
  "department": "EXTC",
  "subject": "RF & Microwave Engineering",
  "board": "Both",
  "semester": 8,
  "question": "Microwave frequencies are roughly in range:",
  "options": [
   "1 Hz to 1 kHz",
   "300 Hz to 3 kHz",
   "above 1 THz only",
   "1 GHz to 300 GHz"
  ],
  "correct_index": 3,
  "explanation": "Microwaves are high-frequency radio waves.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-232",
  "department": "EXTC",
  "subject": "RF & Microwave Engineering",
  "board": "Both",
  "semester": 8,
  "question": "A waveguide is used to:",
  "options": [
   "convert DC to AC",
   "guide microwave signals",
   "amplify audio",
   "store charge"
  ],
  "correct_index": 1,
  "explanation": "Hollow metal tubes guide microwaves.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-233",
  "department": "Mechanical",
  "subject": "Refrigeration & Air Conditioning",
  "board": "Both",
  "semester": 5,
  "question": "COP of refrigerator is ratio of:",
  "options": [
   "work to heat rejected",
   "heat rejected to work",
   "temperature difference",
   "refrigeration effect to work input"
  ],
  "correct_index": 3,
  "explanation": "Higher COP means more efficient.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-234",
  "department": "Mechanical",
  "subject": "Refrigeration & Air Conditioning",
  "board": "Both",
  "semester": 5,
  "question": "Common refrigerant used in domestic fridge today is:",
  "options": [
   "ammonia only",
   "CO2 only",
   "water",
   "R-134a / R-600a"
  ],
  "correct_index": 3,
  "explanation": "Hydrocarbon/HFC refrigerants.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-235",
  "department": "AIML",
  "subject": "Reinforcement Learning",
  "board": "Both",
  "semester": 7,
  "question": "In RL, an agent learns by:",
  "options": [
   "sorting",
   "trial and error with rewards",
   "labelled examples only",
   "clustering"
  ],
  "correct_index": 1,
  "explanation": "Rewards guide policy improvement.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-236",
  "department": "AIML",
  "subject": "Reinforcement Learning",
  "board": "Both",
  "semester": 7,
  "question": "Q-learning estimates:",
  "options": [
   "regression lines",
   "value of state-action pairs",
   "class probabilities",
   "cluster centres"
  ],
  "correct_index": 1,
  "explanation": "Q(s,a) is expected future reward.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-237",
  "department": "Electrical",
  "subject": "Renewable Energy Systems",
  "board": "Both",
  "semester": 6,
  "question": "Solar PV cell converts sunlight directly into:",
  "options": [
   "chemical energy only",
   "electricity",
   "heat only",
   "mechanical energy"
  ],
  "correct_index": 1,
  "explanation": "Photovoltaic effect.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-238",
  "department": "Electrical",
  "subject": "Renewable Energy Systems",
  "board": "Both",
  "semester": 6,
  "question": "Wind turbine power depends strongly on wind speed proportional to:",
  "options": [
   "square root of speed",
   "log of speed",
   "cube of wind speed",
   "wind speed"
  ],
  "correct_index": 2,
  "explanation": "P proportional to v^3.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-239",
  "department": "Mechanical",
  "subject": "Robotics",
  "board": "Both",
  "semester": 7,
  "question": "Degrees of freedom of a robot indicate:",
  "options": [
   "weight",
   "speed only",
   "power",
   "number of independent movements"
  ],
  "correct_index": 3,
  "explanation": "Each joint adds a DOF.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-240",
  "department": "Mechanical",
  "subject": "Robotics",
  "board": "Both",
  "semester": 7,
  "question": "End effector of robot is:",
  "options": [
   "base",
   "controller",
   "power supply",
   "gripper/tool at arm end"
  ],
  "correct_index": 3,
  "explanation": "It interacts with objects.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-241",
  "department": "EXTC",
  "subject": "Satellite Communication",
  "board": "Both",
  "semester": 7,
  "question": "Geostationary satellite altitude is about:",
  "options": [
   "35,786 km",
   "500 km",
   "2,000 km",
   "100 km"
  ],
  "correct_index": 0,
  "explanation": "GEO orbit above equator.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-242",
  "department": "EXTC",
  "subject": "Satellite Communication",
  "board": "Both",
  "semester": 7,
  "question": "Uplink frequency is generally:",
  "options": [
   "higher than downlink",
   "lower than downlink",
   "equal always",
   "zero"
  ],
  "correct_index": 0,
  "explanation": "Higher uplink reduces interference.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-243",
  "department": "EXTC",
  "subject": "Signals & Systems",
  "board": "Both",
  "semester": 3,
  "question": "A system is linear if it satisfies:",
  "options": [
   "superposition",
   "causality only",
   "stability only",
   "memorylessness"
  ],
  "correct_index": 0,
  "explanation": "Homogeneity + additivity = linearity.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-244",
  "department": "EXTC",
  "subject": "Signals & Systems",
  "board": "Both",
  "semester": 3,
  "question": "Fourier transform converts a signal from time domain to:",
  "options": [
   "logic domain",
   "frequency domain",
   "space domain",
   "probability domain"
  ],
  "correct_index": 1,
  "explanation": "It shows frequency components.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-245",
  "department": "Civil",
  "subject": "Smart Cities",
  "board": "Both",
  "semester": 7,
  "question": "Smart city uses ICT to improve:",
  "options": [
   "population",
   "urban services and quality of life",
   "only buildings",
   "traffic fines"
  ],
  "correct_index": 1,
  "explanation": "Data-driven city management.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-246",
  "department": "Civil",
  "subject": "Smart Cities",
  "board": "Both",
  "semester": 7,
  "question": "Which is a smart city feature?",
  "options": [
   "Intelligent traffic management",
   "More manual paperwork",
   "No sensors",
   "Unplanned growth"
  ],
  "correct_index": 0,
  "explanation": "Sensors optimise services.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-247",
  "department": "Electrical",
  "subject": "Smart Grid",
  "board": "Both",
  "semester": 7,
  "question": "Smart grid uses two-way communication between:",
  "options": [
   "only meters",
   "transformers only",
   "utility and consumers",
   "only generators"
  ],
  "correct_index": 2,
  "explanation": "Enables demand response.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-248",
  "department": "Electrical",
  "subject": "Smart Grid",
  "board": "Both",
  "semester": 7,
  "question": "AMI in smart grid stands for:",
  "options": [
   "Advanced Machine Intelligence",
   "Advanced Metering Infrastructure",
   "Automatic Motor Interface",
   "Analog Measurement Instrument"
  ],
  "correct_index": 1,
  "explanation": "Smart meters + communication.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-249",
  "department": "EXTC",
  "subject": "Smart Sensors",
  "board": "Both",
  "semester": 8,
  "question": "A smart sensor includes sensing element plus:",
  "options": [
   "signal processing/intelligence",
   "only wires",
   "battery only",
   "display only"
  ],
  "correct_index": 0,
  "explanation": "It processes and communicates data.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-250",
  "department": "EXTC",
  "subject": "Smart Sensors",
  "board": "Both",
  "semester": 8,
  "question": "MEMS stands for:",
  "options": [
   "Micro-Electro-Mechanical Systems",
   "Mega Electronic Machine System",
   "Micro Energy Motor Sensor",
   "Multi Element Measuring Scale"
  ],
  "correct_index": 0,
  "explanation": "Tiny mechanical + electrical devices.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-251",
  "department": "CSE",
  "subject": "Software Engineering",
  "board": "Both",
  "semester": 5,
  "question": "Which model is best when requirements are well understood and stable?",
  "options": [
   "Spiral",
   "Prototyping",
   "Agile only",
   "Waterfall"
  ],
  "correct_index": 3,
  "explanation": "Waterfall suits fixed, clear requirements.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-252",
  "department": "CSE",
  "subject": "Software Engineering",
  "board": "Both",
  "semester": 5,
  "question": "Unit testing is performed by:",
  "options": [
   "developers",
   "end users only",
   "managers",
   "customers"
  ],
  "correct_index": 0,
  "explanation": "Developers test individual units of code.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-253",
  "department": "AIML",
  "subject": "Statistical Learning",
  "board": "Both",
  "semester": 5,
  "question": "Bias-variance tradeoff: increasing model complexity generally:",
  "options": [
   "increases bias",
   "has no effect",
   "reduces bias but increases variance",
   "reduces both always"
  ],
  "correct_index": 2,
  "explanation": "Flexible models fit more but vary more.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-254",
  "department": "AIML",
  "subject": "Statistical Learning",
  "board": "Both",
  "semester": 5,
  "question": "Cross-validation is used to:",
  "options": [
   "train faster",
   "increase data size",
   "remove features",
   "estimate model performance on unseen data"
  ],
  "correct_index": 3,
  "explanation": "It rotates train/test folds.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-255",
  "department": "Civil",
  "subject": "Steel Structures",
  "board": "Both",
  "semester": 5,
  "question": "Main advantage of steel structures is:",
  "options": [
   "no corrosion",
   "low cost always",
   "high strength to weight ratio",
   "fire resistance"
  ],
  "correct_index": 2,
  "explanation": "Strong and ductile.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-256",
  "department": "Civil",
  "subject": "Steel Structures",
  "board": "Both",
  "semester": 5,
  "question": "Riveted/welded connections transfer:",
  "options": [
   "water",
   "sound",
   "forces between members",
   "heat"
  ],
  "correct_index": 2,
  "explanation": "Joints connect steel members.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-257",
  "department": "Mechanical",
  "subject": "Strength of Materials",
  "board": "Both",
  "semester": 3,
  "question": "Stress is defined as:",
  "options": [
   "force times area",
   "strain per length",
   "load per volume",
   "force per unit area"
  ],
  "correct_index": 3,
  "explanation": "Stress = P/A.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-258",
  "department": "Mechanical",
  "subject": "Strength of Materials",
  "board": "Both",
  "semester": 3,
  "question": "Hooke's law states stress is proportional to:",
  "options": [
   "area",
   "length",
   "strain within elastic limit",
   "temperature"
  ],
  "correct_index": 2,
  "explanation": "sigma = E * epsilon.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-259",
  "department": "Civil",
  "subject": "Structural Analysis",
  "board": "Both",
  "semester": 4,
  "question": "A simply supported beam with central point load has maximum bending moment at:",
  "options": [
   "supports",
   "quarter span",
   "ends",
   "centre"
  ],
  "correct_index": 3,
  "explanation": "Mmax = PL/4 at centre.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-260",
  "department": "Civil",
  "subject": "Structural Analysis",
  "board": "Both",
  "semester": 4,
  "question": "Degree of indeterminacy increases with:",
  "options": [
   "lighter load",
   "extra supports/constraints",
   "fewer supports",
   "longer span only"
  ],
  "correct_index": 1,
  "explanation": "More unknowns than equations.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-261",
  "department": "Civil",
  "subject": "Surveying",
  "board": "Both",
  "semester": 3,
  "question": "Chain surveying is suitable for:",
  "options": [
   "tunnels only",
   "small flat areas",
   "large hilly areas",
   "underwater"
  ],
  "correct_index": 1,
  "explanation": "Simple linear measurements.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-262",
  "department": "Civil",
  "subject": "Surveying",
  "board": "Both",
  "semester": 3,
  "question": "Benchmark in surveying is:",
  "options": [
   "level bubble",
   "fixed reference point of known elevation",
   "starting chain",
   "compass needle"
  ],
  "correct_index": 1,
  "explanation": "Reference for heights.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-263",
  "department": "Electrical",
  "subject": "Switchgear & Protection",
  "board": "Both",
  "semester": 6,
  "question": "A circuit breaker main function is to:",
  "options": [
   "interrupt fault current safely",
   "generate power",
   "step up voltage",
   "measure energy"
  ],
  "correct_index": 0,
  "explanation": "It clears faults automatically.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-264",
  "department": "Electrical",
  "subject": "Switchgear & Protection",
  "board": "Both",
  "semester": 6,
  "question": "Relay in protection system:",
  "options": [
   "supplies power",
   "stores energy",
   "cools transformer",
   "detects fault and signals breaker"
  ],
  "correct_index": 3,
  "explanation": "Relays sense abnormal conditions.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-265",
  "department": "CSE",
  "subject": "Theory of Computation",
  "board": "Both",
  "semester": 4,
  "question": "A DFA has, for each state and symbol:",
  "options": [
   "zero or more transitions",
   "two transitions",
   "no transition",
   "exactly one transition"
  ],
  "correct_index": 3,
  "explanation": "Deterministic means exactly one next state.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-266",
  "department": "CSE",
  "subject": "Theory of Computation",
  "board": "Both",
  "semester": 4,
  "question": "Which language class is recognised by a pushdown automaton?",
  "options": [
   "Recursive only",
   "Finite only",
   "Context-free",
   "Regular only"
  ],
  "correct_index": 2,
  "explanation": "PDAs recognise context-free languages.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-267",
  "department": "Mechanical",
  "subject": "Theory of Machines",
  "board": "Both",
  "semester": 4,
  "question": "A four-bar linkage has how many links?",
  "options": [
   "3",
   "5",
   "2",
   "4"
  ],
  "correct_index": 3,
  "explanation": "Four rigid links including frame.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-268",
  "department": "Mechanical",
  "subject": "Theory of Machines",
  "board": "Both",
  "semester": 4,
  "question": "Flywheel is used to:",
  "options": [
   "store fuel",
   "cool engine",
   "reduce speed fluctuations",
   "increase speed"
  ],
  "correct_index": 2,
  "explanation": "It stores kinetic energy.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-269",
  "department": "Mechanical",
  "subject": "Thermodynamics",
  "board": "Both",
  "semester": 3,
  "question": "First law of thermodynamics is based on conservation of:",
  "options": [
   "entropy",
   "energy",
   "mass",
   "momentum"
  ],
  "correct_index": 1,
  "explanation": "Energy cannot be created or destroyed.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-270",
  "department": "Mechanical",
  "subject": "Thermodynamics",
  "board": "Both",
  "semester": 3,
  "question": "Carnot engine efficiency depends only on:",
  "options": [
   "pressure only",
   "source and sink temperatures",
   "working fluid",
   "engine size"
  ],
  "correct_index": 1,
  "explanation": "eta = 1 - T2/T1.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-271",
  "department": "Civil",
  "subject": "Traffic Engineering",
  "board": "Both",
  "semester": 7,
  "question": "Traffic signal cycle time is time for:",
  "options": [
   "green only",
   "red only",
   "one complete sequence of signals",
   "one vehicle to cross"
  ],
  "correct_index": 2,
  "explanation": "All phases complete.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-272",
  "department": "Civil",
  "subject": "Traffic Engineering",
  "board": "Both",
  "semester": 7,
  "question": "PCU stands for:",
  "options": [
   "Private Car Usage",
   "Pedestrian Crossing Unit",
   "Passenger Car Unit",
   "Public Carrier Utility"
  ],
  "correct_index": 2,
  "explanation": "Standard traffic unit.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-273",
  "department": "Chemical",
  "subject": "Transport Phenomena",
  "board": "Both",
  "semester": 5,
  "question": "Momentum, heat and mass transfer are analogous because all involve:",
  "options": [
   "phase change only",
   "rotation",
   "flux driven by a gradient",
   "chemical reaction"
  ],
  "correct_index": 2,
  "explanation": "Newton/Fourier/Fick laws similar.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-274",
  "department": "Chemical",
  "subject": "Transport Phenomena",
  "board": "Both",
  "semester": 5,
  "question": "Viscosity is resistance of fluid to:",
  "options": [
   "flow/shear",
   "compression",
   "heating",
   "evaporation"
  ],
  "correct_index": 0,
  "explanation": "Internal friction.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-275",
  "department": "Civil",
  "subject": "Transportation Engineering",
  "board": "Both",
  "semester": 4,
  "question": "Camber in roads is provided for:",
  "options": [
   "overtaking",
   "parking",
   "drainage of rain water",
   "speed increase"
  ],
  "correct_index": 2,
  "explanation": "Slope sheds water sideways.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-276",
  "department": "Civil",
  "subject": "Transportation Engineering",
  "board": "Both",
  "semester": 4,
  "question": "Flexible pavement layers distribute load through:",
  "options": [
   "tension only",
   "grain-to-grain contact",
   "slab action",
   "arch action"
  ],
  "correct_index": 1,
  "explanation": "Granular layers spread load.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-277",
  "department": "Civil",
  "subject": "Urban Planning",
  "board": "Both",
  "semester": 8,
  "question": "Zoning in urban planning separates:",
  "options": [
   "land uses like residential, commercial, industrial",
   "people by income only",
   "roads by colour",
   "buildings by height only"
  ],
  "correct_index": 0,
  "explanation": "Organised land use.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-278",
  "department": "Civil",
  "subject": "Urban Planning",
  "board": "Both",
  "semester": 8,
  "question": "Master plan is prepared for:",
  "options": [
   "long-term development of a city",
   "one building",
   "one road",
   "daily traffic"
  ],
  "correct_index": 0,
  "explanation": "Guiding future growth.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-279",
  "department": "EXTC",
  "subject": "VLSI Design",
  "board": "Both",
  "semester": 6,
  "question": "CMOS logic uses which transistors?",
  "options": [
   "NMOS and PMOS",
   "only NMOS",
   "only BJT",
   "only JFET"
  ],
  "correct_index": 0,
  "explanation": "Complementary MOS pairs.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-280",
  "department": "EXTC",
  "subject": "VLSI Design",
  "board": "Both",
  "semester": 6,
  "question": "Moore's law predicts transistor count roughly:",
  "options": [
   "halves yearly",
   "stays constant",
   "triples monthly",
   "doubles about every two years"
  ],
  "correct_index": 3,
  "explanation": "Empirical trend in chip density.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-281",
  "department": "Civil",
  "subject": "Water Resources Engineering",
  "board": "Both",
  "semester": 6,
  "question": "A dam is built mainly to:",
  "options": [
   "generate only electricity",
   "supply roads",
   "store soil",
   "store water and control floods"
  ],
  "correct_index": 3,
  "explanation": "Multipurpose water storage.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-282",
  "department": "Civil",
  "subject": "Water Resources Engineering",
  "board": "Both",
  "semester": 6,
  "question": "Irrigation efficiency improves by:",
  "options": [
   "drip irrigation",
   "flood irrigation",
   "open channels only",
   "overwatering"
  ],
  "correct_index": 0,
  "explanation": "Drip saves water.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-283",
  "department": "CSE",
  "subject": "Web Technology",
  "board": "Both",
  "semester": 5,
  "question": "Which tag creates a hyperlink in HTML?",
  "options": [
   "<a>",
   "<link> only",
   "<href>",
   "<url>"
  ],
  "correct_index": 0,
  "explanation": "Anchor tag <a href=...> creates links.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-284",
  "department": "CSE",
  "subject": "Web Technology",
  "board": "Both",
  "semester": 5,
  "question": "CSS property used to change text colour is:",
  "options": [
   "font-color",
   "text-style",
   "foreground",
   "color"
  ],
  "correct_index": 3,
  "explanation": "The color property sets text colour.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-285",
  "department": "EXTC",
  "subject": "Wireless Communication",
  "board": "Both",
  "semester": 6,
  "question": "In cellular systems, frequency reuse increases:",
  "options": [
   "interference only",
   "cell size",
   "power needed",
   "capacity"
  ],
  "correct_index": 3,
  "explanation": "Same frequencies reused in distant cells.",
  "difficulty": "easy",
  "published": true,
  "is_sample": true
 },
 {
  "id": "seed-286",
  "department": "EXTC",
  "subject": "Wireless Communication",
  "board": "Both",
  "semester": 6,
  "question": "Handover occurs when a mobile user:",
  "options": [
   "switches off phone",
   "charges battery",
   "opens an app",
   "moves from one cell to another"
  ],
  "correct_index": 3,
  "explanation": "Call transfers to new base station.",
  "difficulty": "medium",
  "published": true,
  "is_sample": true
 }
];

export function quizSubjectsFor(department, semester) {
  const sem = Number(semester) || 0;
  if (department && department !== 'All' && QUIZ_CATALOG[department]) {
    const sems = QUIZ_CATALOG[department].semesters;
    if (sem) return [...(sems[String(sem)] || [])];
    return [...new Set(Object.values(sems).flat())].sort();
  }
  if (sem) return [...new Set(Object.values(QUIZ_CATALOG).flatMap(d => d.semesters[String(sem)] || []))].sort();
  return [...QUIZ_SUBJECTS];
}

// Does a question belong to the selected department/semester/subject?
// Shared subjects (e.g. DSA in CSE/IT/AIML) match through the catalogue even
// when the stored row's department/semester is the primary one.
export function quizQuestionMatches(q, department, semester, subject) {
  const sem = Number(semester) || 0;
  if (subject && subject !== 'All' && q.subject !== subject) return false;
  if (department && department !== 'All') {
    const inCatalog = quizSubjectsFor(department, sem).includes(q.subject);
    if (!(q.department === department || q.department === 'All' || inCatalog)) return false;
    if (sem && !(Number(q.semester) === sem || quizSubjectsFor(department, sem).includes(q.subject))) return false;
  } else if (sem) {
    if (!(Number(q.semester) === sem || quizSubjectsFor('All', sem).includes(q.subject))) return false;
  }
  return true;
}
