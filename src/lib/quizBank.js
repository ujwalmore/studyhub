// Expanded SAMPLE quiz bank + random-set helpers.
//
// The catalogue ships 2 hand-written sample MCQs per subject. To give every
// subject a 20-question quiz that can change on requiz, this module expands
// each subject to a 40-question sample bank at runtime from compact concept
// banks (templates x concepts). Nothing here is seeded into Supabase: the
// generated samples stay local, are badged "Sample" in the UI, and merge
// with real admin-added DB questions. Admin questions therefore increase the
// pool beyond 40 per subject without a huge SQL seed.
import { QUIZ_CATALOG, QUIZ_SUBJECTS, seedQuizQuestions } from './quizCatalog.js';

export const QUIZ_QUESTIONS_PER_ATTEMPT = 20;
export const QUIZ_SAMPLE_BANK_PER_SUBJECT = 40;

const c = (term, definition, purpose) => ({ term, definition, purpose });

// Concept banks by subject family. Each entry: term, plain-English
// definition, and the purpose/application used by scenario templates.
const CONCEPT_BANKS = {
  programming: [
    c('Algorithm', 'a step-by-step procedure used to solve a problem', 'planning the exact steps before coding a solution'),
    c('Variable', 'a named storage location that holds a value', 'storing data that a program needs to reuse'),
    c('Loop', 'a control structure that repeats a block of code', 'repeating an action until a condition changes'),
    c('Function', 'a reusable block of code that performs one task', 'avoiding repeated code by calling the same logic'),
    c('Array', 'an ordered collection of elements stored by index', 'keeping many values of the same type together'),
    c('Stack', 'a data structure that follows Last In, First Out order', 'undo actions and expression evaluation'),
    c('Queue', 'a data structure that follows First In, First Out order', 'processing tasks in arrival order'),
    c('Linked list', 'a chain of nodes where each node points to the next', 'inserting and deleting items without shifting others'),
    c('Tree', 'a hierarchical structure of nodes with parent-child links', 'representing folders, menus and search hierarchies'),
    c('Hashing', 'mapping a key to a storage location with a hash function', 'finding records quickly by key'),
    c('Recursion', 'a technique where a function calls itself on smaller input', 'solving problems that break into smaller copies'),
    c('Object', 'an instance that combines data with related behaviour', 'modelling a real entity such as a student or account'),
    c('Inheritance', 'a mechanism where a class reuses features of a parent class', 'sharing common behaviour between related classes'),
    c('Polymorphism', 'the ability of one interface to take many forms', 'calling the same method name on different object types'),
    c('Exception', 'an abnormal event that interrupts normal program flow', 'handling errors such as invalid input safely'),
    c('Debugging', 'the process of finding and fixing errors in code', 'tracking why a program gives wrong output'),
    c('Compiler', 'a translator that converts a whole program into machine code', 'producing an executable file before running'),
    c('Interpreter', 'a translator that executes program statements step by step', 'running scripts without a separate build step'),
    c('Time complexity', 'a measure of how running time grows with input size', 'comparing which algorithm stays fast on large data'),
    c('Sorting', 'arranging data in a defined order such as ascending', 'preparing data for faster searching'),
  ],
  systems: [
    c('Operating system', 'software that manages hardware, processes and files', 'running applications on a computer or phone'),
    c('Process', 'a program that is currently being executed', 'running an application instance'),
    c('Thread', 'the smallest unit of execution inside a process', 'doing several tasks inside one application'),
    c('Scheduling', 'selecting which process or task runs next on the CPU', 'sharing processor time fairly between programs'),
    c('Deadlock', 'a state where processes wait forever for each other', 'diagnosing programs that hang while holding resources'),
    c('Virtual memory', 'a technique that lets programs use more memory than RAM', 'running large programs on limited physical memory'),
    c('File system', 'the method used to organise and store files on a disk', 'creating folders and finding saved documents'),
    c('Database', 'an organised collection of related data', 'storing student, product and order records'),
    c('Primary key', 'a column that uniquely identifies each table row', 'preventing duplicate records in a table'),
    c('Normalisation', 'organising tables to reduce repeated data', 'avoiding update errors caused by duplication'),
    c('SQL', 'a language used to query and manage relational data', 'fetching filtered records from a database'),
    c('Transaction', 'a unit of database work that succeeds or fails as a whole', 'keeping money transfers consistent'),
    c('Index', 'a structure that speeds up searching in a database', 'finding rows quickly in a large table'),
    c('Network layer', 'the layer that routes packets between different networks', 'sending data across the internet'),
    c('TCP', 'a reliable protocol that delivers data in order', 'loading web pages without losing data'),
    c('IP address', 'a numeric label that identifies a device on a network', 'addressing packets to the correct device'),
    c('DNS', 'the system that converts domain names into IP addresses', 'opening a website by its name'),
    c('Cache', 'a small fast storage area for frequently used data', 'speeding up repeated access to the same data'),
    c('Load balancing', 'distributing traffic across several servers', 'keeping a busy website responsive'),
    c('API', 'an interface that lets two software systems communicate', 'connecting a mobile app to a server'),
  ],
  webSecurity: [
    c('HTML', 'the markup language that structures web page content', 'building headings, paragraphs and forms on a page'),
    c('CSS', 'the language that controls the presentation of web pages', 'styling colours, spacing and layout'),
    c('JavaScript', 'a programming language that adds behaviour to web pages', 'making buttons and forms interactive'),
    c('HTTP', 'the request-response protocol used by web browsers and servers', 'loading pages and submitting forms'),
    c('HTTPS', 'HTTP protected by encryption', 'sending passwords and payments safely'),
    c('Frontend', 'the part of an application that users see and interact with', 'designing screens and user flows'),
    c('Backend', 'the server-side logic and data layer of an application', 'processing orders and storing records'),
    c('Responsive design', 'design that adapts layout to different screen sizes', 'making one website work on phone and desktop'),
    c('Authentication', 'verifying the identity of a user', 'checking a password before login'),
    c('Authorisation', 'deciding what an identified user is allowed to access', 'allowing only the admin to open the admin panel'),
    c('Encryption', 'converting readable data into a coded form', 'protecting private messages in transit'),
    c('Hashing', 'converting data into a fixed-size one-way fingerprint', 'storing password checks without plain passwords'),
    c('Firewall', 'a system that filters network traffic by security rules', 'blocking unwanted incoming connections'),
    c('Phishing', 'a trick that imitates a trusted source to steal credentials', 'recognising fake login emails'),
    c('Malware', 'harmful software designed to damage or spy on a system', 'understanding virus and ransomware risks'),
    c('Session', 'stored state that remembers a user across requests', 'keeping a student logged in between pages'),
    c('Cookie', 'small data stored by a browser for a website', 'remembering preferences on a device'),
    c('REST', 'an API style based on resources and standard HTTP methods', 'designing clean endpoints for an app'),
    c('Version control', 'a system that tracks changes to code over time', 'collaborating and undoing bad changes safely'),
    c('Testing', 'checking software behaviour against expected results', 'catching bugs before students use a feature'),
  ],
  dataAi: [
    c('Dataset', 'a collection of examples used for analysis or training', 'feeding data into a model or report'),
    c('Feature', 'an input variable used by a machine learning model', 'giving a model measurable information'),
    c('Label', 'the target output that a supervised model must predict', 'teaching a model the correct answer'),
    c('Training', 'the process of learning patterns from examples', 'fitting a model to historical data'),
    c('Validation', 'checking a model on data used for tuning decisions', 'choosing settings without touching the final test data'),
    c('Test set', 'unseen data used for final model evaluation', 'measuring real performance honestly'),
    c('Classification', 'predicting which category an example belongs to', 'detecting spam or disease categories'),
    c('Regression', 'predicting a continuous numeric value', 'forecasting price, marks or temperature'),
    c('Clustering', 'grouping similar unlabelled examples together', 'finding natural customer segments'),
    c('Overfitting', 'memorising training data and generalising poorly', 'explaining high training score but poor new-data score'),
    c('Underfitting', 'using a model too simple to capture the pattern', 'explaining poor accuracy on both training and new data'),
    c('Neural network', 'a layered model inspired by connected neurons', 'learning complex patterns in images and text'),
    c('Gradient descent', 'an iterative method that reduces loss step by step', 'training model weights towards lower error'),
    c('Loss function', 'a measure of how wrong model predictions are', 'guiding training improvements'),
    c('Accuracy', 'the proportion of predictions that are correct', 'reporting overall model correctness'),
    c('Precision', 'the proportion of positive predictions that are truly positive', 'checking how trustworthy positive alerts are'),
    c('Recall', 'the proportion of actual positives that the model finds', 'checking how many real cases are missed'),
    c('Data cleaning', 'fixing missing, wrong or inconsistent data', 'preparing raw data before analysis'),
    c('Visualisation', 'representing data graphically to reveal patterns', 'showing trends to decision makers'),
    c('Bias', 'a systematic error or unfair preference in data or model output', 'checking whether results treat groups unfairly'),
  ],
  electronics: [
    c('Voltage', 'the electric potential difference between two points', 'driving current through a circuit'),
    c('Current', 'the rate of flow of electric charge', 'powering lamps, motors and circuits'),
    c('Resistance', 'the opposition a material offers to current flow', 'limiting current in a circuit'),
    c('Capacitor', 'a component that stores energy in an electric field', 'smoothing supply voltage and timing circuits'),
    c('Inductor', 'a component that stores energy in a magnetic field', 'filtering signals and storing energy in converters'),
    c('Diode', 'a device that conducts mainly in one direction', 'rectifying AC and protecting circuits'),
    c('Transistor', 'a semiconductor device used for amplification and switching', 'building amplifiers and digital logic'),
    c('Amplifier', 'a circuit that increases signal strength', 'making a weak sensor signal usable'),
    c('Oscillator', 'a circuit that generates a periodic waveform', 'creating clock signals'),
    c('Rectifier', 'a circuit that converts AC into DC', 'charging batteries from mains supply'),
    c('Logic gate', 'a circuit that performs a Boolean operation', 'building decision circuits from AND, OR and NOT'),
    c('Flip-flop', 'a circuit that stores one bit of information', 'building counters and registers'),
    c('Multiplexer', 'a circuit that selects one input from many', 'sharing one line between several signals'),
    c('ADC', 'a converter that changes analog signals into digital values', 'reading temperature sensors with a microcontroller'),
    c('DAC', 'a converter that changes digital values into analog signals', 'generating audio or control voltage'),
    c('Sensor', 'a device that converts a physical quantity into an electrical signal', 'measuring temperature, light or distance'),
    c('Actuator', 'a device that converts electrical energy into motion or action', 'moving a robot arm or opening a valve'),
    c('Feedback', 'returning part of the output to influence the input', 'keeping speed, temperature or voltage stable'),
    c('Bandwidth', 'the range of frequencies a system can handle', 'judging how much signal detail can pass'),
    c('Impedance', 'the total opposition to alternating current', 'matching circuits for maximum power transfer'),
  ],
  communications: [
    c('Modulation', 'varying a carrier signal according to a message signal', 'sending voice or data over radio waves'),
    c('Demodulation', 'recovering the original message from a modulated carrier', 'receiving broadcast audio clearly'),
    c('Bandwidth', 'the frequency range occupied by a signal', 'deciding how much data a channel can carry'),
    c('Multiplexing', 'sharing one channel between several signals', 'carrying many calls on one link'),
    c('Antenna', 'a device that radiates and receives electromagnetic waves', 'sending and receiving wireless signals'),
    c('Propagation', 'the travel of a wave through a medium or space', 'predicting signal coverage'),
    c('Attenuation', 'the reduction of signal strength during travel', 'explaining weak signals over long cables'),
    c('Noise', 'an unwanted disturbance that corrupts a signal', 'understanding poor audio or data errors'),
    c('Signal-to-noise ratio', 'the ratio of useful signal power to noise power', 'judging communication quality'),
    c('Sampling', 'taking measurements of a signal at regular time intervals', 'converting voice into digital form'),
    c('Quantisation', 'representing sample amplitudes with discrete levels', 'storing sampled signals as numbers'),
    c('Encoding', 'representing data with a defined set of symbols or bits', 'preparing data for transmission or storage'),
    c('Error detection', 'identifying errors introduced during transmission', 'asking for corrupted packets again'),
    c('Handover', 'transferring a mobile connection from one cell to another', 'keeping a call alive while travelling'),
    c('Latency', 'the delay between sending and receiving data', 'judging responsiveness in calls and games'),
    c('Throughput', 'the amount of data successfully delivered per unit time', 'measuring real network speed'),
    c('Optical fibre', 'a strand that guides light by total internal reflection', 'carrying high-speed internet over long distance'),
    c('Satellite link', 'a communication path relayed through an orbiting satellite', 'connecting remote areas'),
    c('Spectrum', 'the range of radio frequencies available for communication', 'allocating bands to mobile operators'),
    c('Protocol', 'a set of rules that govern communication between devices', 'making devices from different makers interoperate'),
  ],
  electrical: [
    c("Ohm's law", 'the relation stating voltage equals current multiplied by resistance', 'calculating current in a simple circuit'),
    c('Electric power', 'the rate at which electrical energy is transferred', 'rating appliances and motors'),
    c('Power factor', 'the ratio of active power to apparent power', 'judging how efficiently supply capacity is used'),
    c('Transformer', 'a device that changes AC voltage by mutual induction', 'stepping voltage up for transmission and down for use'),
    c('Generator', 'a machine that converts mechanical energy into electrical energy', 'producing electricity in power plants'),
    c('Motor', 'a machine that converts electrical energy into mechanical energy', 'driving fans, pumps and machines'),
    c('Slip', 'the relative difference between synchronous and rotor speed', 'explaining induction motor operation'),
    c('Synchronous speed', 'the speed of the rotating magnetic field in an AC machine', 'finding the speed limit of induction motors'),
    c('Circuit breaker', 'a device that interrupts fault current safely', 'protecting equipment during a short circuit'),
    c('Relay', 'a device that detects abnormal conditions and signals a breaker', 'starting protection action during faults'),
    c('Earthing', 'connecting equipment to earth for safety and fault paths', 'protecting users from electric shock'),
    c('Insulation', 'material that prevents unwanted current leakage or contact', 'keeping conductors safe to handle'),
    c('Capacitor bank', 'a group of capacitors used for reactive power compensation', 'improving power factor in a factory'),
    c('Load flow', 'a study that finds bus voltages and power flows in a network', 'planning safe operation of a power grid'),
    c('Short circuit', 'an abnormal low-impedance path that causes high current', 'sizing protective devices'),
    c('Protection', 'the practice of isolating faulty sections of a power system', 'preventing a local fault from spreading'),
    c('Harmonics', 'distortion components at multiples of the fundamental frequency', 'explaining overheating in electrical equipment'),
    c('Efficiency', 'the ratio of useful output to total input', 'comparing machine performance'),
    c('Three-phase supply', 'three alternating voltages separated by 120 degrees', 'powering industrial motors smoothly'),
    c('Frequency', 'the number of cycles completed per second', 'specifying AC supply such as 50 Hz'),
  ],
  mechanical: [
    c('Force', 'a push or pull that can change motion', 'analysing loads on machines and structures'),
    c('Torque', 'the rotational effect of a force about an axis', 'tightening bolts and driving shafts'),
    c('Stress', 'internal force per unit area in a material', 'checking whether a part will fail'),
    c('Strain', 'deformation divided by original length', 'measuring how much a material stretches'),
    c('Elasticity', 'the ability of a material to recover its shape after loading', 'designing springs'),
    c('Plasticity', 'permanent deformation that remains after load removal', 'forming metal parts'),
    c('Fatigue', 'failure caused by repeated cyclic loading', 'designing rotating shafts for long life'),
    c('Bearing', 'a component that supports a rotating shaft and reduces friction', 'letting wheels and shafts rotate smoothly'),
    c('Gear', 'a toothed wheel that transmits motion and power', 'changing speed and torque between shafts'),
    c('Shaft', 'a rotating element that transmits torque', 'carrying power from a motor to a machine'),
    c('Coupling', 'a device that connects two shafts together', 'joining a motor shaft to a pump shaft'),
    c('Flywheel', 'a heavy wheel that stores rotational energy', 'smoothing speed fluctuations in engines'),
    c('Linkage', 'connected rigid links that produce controlled motion', 'building mechanisms such as wipers'),
    c('Vibration', 'oscillatory motion about an equilibrium position', 'diagnosing imbalance in rotating machines'),
    c('Damping', 'dissipation of vibration energy', 'reducing shaking in vehicles and machines'),
    c('Factor of safety', 'the ratio of material strength to working load or stress', 'keeping designs safe under uncertainty'),
    c('Tolerance', 'the allowable variation in a dimension', 'ensuring parts fit together in assembly'),
    c('Friction', 'resistance to relative motion between surfaces', 'designing brakes and clutches'),
    c('Lubrication', 'reducing friction and wear with a lubricant film', 'extending bearing and engine life'),
    c('Balancing', 'distributing mass to reduce vibration in rotating parts', 'smoothing wheels and rotors'),
  ],
  thermal: [
    c('Thermodynamics', 'the study of energy, heat and work interactions', 'analysing engines and refrigerators'),
    c('Temperature', 'a measure of the thermal state of a body', 'deciding the direction of heat flow'),
    c('Heat', 'energy transferred because of a temperature difference', 'heating water and rooms'),
    c('Work', 'energy transferred when a force moves its point of application', 'lifting loads and driving pistons'),
    c('Entropy', 'a measure related to energy dispersal and disorder', 'judging irreversibility in processes'),
    c('Enthalpy', 'internal energy plus pressure multiplied by volume', 'analysing flow processes such as turbines'),
    c('Conduction', 'heat transfer through direct contact or a solid', 'heat moving through a metal rod'),
    c('Convection', 'heat transfer by movement of a fluid', 'cooling engines with flowing coolant'),
    c('Radiation', 'heat transfer by electromagnetic waves', 'warmth received from the sun'),
    c('Viscosity', 'the resistance of a fluid to flow or shear', 'selecting lubricating oil'),
    c('Pressure', 'force applied per unit area', 'designing pipes and pressure vessels'),
    c('Bernoulli principle', 'energy conservation along a streamline for flowing fluid', 'explaining lift and venturi meters'),
    c('Reynolds number', 'the ratio of inertial force to viscous force in flow', 'predicting laminar or turbulent flow'),
    c('Compressor', 'a machine that raises the pressure of a gas', 'supplying compressed air and refrigeration cycles'),
    c('Turbine', 'a machine that converts fluid energy into shaft work', 'generating power from steam or water'),
    c('Pump', 'a machine that adds energy to a liquid to move it', 'lifting water to an overhead tank'),
    c('Refrigeration', 'removing heat from a space to keep it cold', 'preserving food in a refrigerator'),
    c('COP', 'the ratio of desired heating or cooling effect to work input', 'comparing refrigerator efficiency'),
    c('Combustion', 'a chemical reaction of fuel with oxygen that releases heat', 'burning fuel in engines and boilers'),
    c('Thermal efficiency', 'the ratio of useful work output to heat input', 'comparing engine performance'),
  ],
  manufacturing: [
    c('Casting', 'pouring molten metal into a mould to form a part', 'making engine blocks and housings'),
    c('Forging', 'shaping metal by compressive force', 'making strong crankshafts and tools'),
    c('Welding', 'joining materials by fusion or pressure', 'fabricating frames and pipelines'),
    c('Machining', 'removing material with cutting tools to shape a part', 'producing accurate shafts and holes'),
    c('CNC', 'computer numerical control of machine tools', 'repeating accurate machining operations'),
    c('Tool life', 'the useful cutting duration of a tool before replacement', 'planning production cost and quality'),
    c('Jig', 'a device that holds work and guides the cutting tool', 'drilling repeated holes accurately'),
    c('Fixture', 'a device that locates and holds a workpiece', 'keeping parts steady during machining'),
    c('Quality', 'the degree to which a product meets requirements', 'reducing defects and customer complaints'),
    c('Inspection', 'checking characteristics against specified requirements', 'accepting or rejecting finished parts'),
    c('Tolerance', 'the allowable variation in a manufactured dimension', 'ensuring mating parts assemble correctly'),
    c('Surface finish', 'the texture quality of a machined surface', 'reducing friction and improving appearance'),
    c('Additive manufacturing', 'building parts layer by layer from a digital model', 'prototyping complex shapes quickly'),
    c('Automation', 'using machines and control systems to reduce manual work', 'increasing production speed and consistency'),
    c('PLC', 'a programmable controller used for industrial automation', 'controlling conveyors and machines'),
    c('Robot', 'a programmable machine that performs manipulation tasks', 'welding and handling parts on a line'),
    c('Maintenance', 'actions that preserve or restore equipment function', 'avoiding breakdowns during production'),
    c('Preventive maintenance', 'planned servicing done before failure occurs', 'changing oil and belts on schedule'),
    c('Inventory', 'stored materials, parts or finished products', 'balancing availability against storage cost'),
    c('Production planning', 'scheduling resources and jobs to meet demand', 'deciding what to make and when'),
  ],
  civilStructural: [
    c('Load', 'a force applied to a structure', 'designing beams, columns and foundations'),
    c('Dead load', 'the permanent load from the self-weight of a structure', 'estimating the weight a foundation must carry'),
    c('Live load', 'variable load from occupants, furniture or vehicles', 'designing floors and bridges for use'),
    c('Beam', 'a structural member that mainly resists bending', 'supporting slabs across a span'),
    c('Column', 'a vertical member that mainly carries compression', 'transferring floor loads to foundations'),
    c('Slab', 'a flat horizontal structural element forming floors or roofs', 'providing usable floor area'),
    c('Foundation', 'the part that transfers structural load safely to soil', 'preventing building settlement failure'),
    c('Reinforcement', 'steel provided in concrete mainly to resist tension', 'strengthening RCC beams and slabs'),
    c('Concrete', 'a composite of cement, aggregate and water that hardens', 'building durable structural members'),
    c('Curing', 'keeping concrete moist so hydration can gain strength', 'avoiding weak and cracked concrete'),
    c('Bending moment', 'the internal moment that causes a member to bend', 'designing beam reinforcement'),
    c('Shear force', 'the internal transverse force in a member', 'checking diagonal cracking in beams'),
    c('Deflection', 'displacement of a structure under load', 'keeping floors from sagging excessively'),
    c('Buckling', 'sudden lateral instability of a compression member', 'designing slender columns safely'),
    c('Ductility', 'the ability to deform significantly before failure', 'absorbing earthquake energy safely'),
    c('Bearing capacity', 'the maximum pressure soil can support safely', 'sizing foundations'),
    c('Settlement', 'downward movement of a foundation into soil', 'avoiding cracks from uneven movement'),
    c('Retaining wall', 'a wall that holds back soil or other material', 'supporting excavations and embankments'),
    c('Truss', 'a structure of triangulated members carrying axial forces', 'spanning roofs and bridges efficiently'),
    c('Factor of safety', 'the ratio of capacity to expected load', 'keeping structural design safe'),
  ],
  civilInfra: [
    c('Surveying', 'measuring positions, distances and elevations on land', 'preparing maps and setting out construction'),
    c('Benchmark', 'a fixed reference point of known elevation', 'starting level measurements on a site'),
    c('Contour', 'a line joining points of equal elevation', 'reading slopes from a topographic map'),
    c('Drainage', 'removing excess water from land or roads', 'preventing flooding and pavement damage'),
    c('Camber', 'the cross slope provided on a road surface', 'draining rain water off a road'),
    c('Pavement', 'the layered road surface structure that carries traffic load', 'designing durable highways'),
    c('Traffic flow', 'the movement of vehicles through a road network', 'planning signals and road capacity'),
    c('Traffic signal', 'a device that controls conflicting movements at an intersection', 'reducing collisions and organising flow'),
    c('Hydrology', 'the study of water movement and distribution', 'estimating flood and water availability'),
    c('Runoff', 'water that flows over the land surface after rain', 'sizing drains and culverts'),
    c('Watershed', 'the land area that drains to a common outlet', 'planning water conservation'),
    c('Irrigation', 'supplying water to crops in a controlled way', 'improving agricultural yield'),
    c('Dam', 'a barrier built to store water and control floods', 'supplying water and generating power'),
    c('Bridge', 'a structure carrying a route over an obstacle', 'crossing rivers and valleys'),
    c('Zoning', 'separating land uses such as residential and industrial', 'planning orderly city growth'),
    c('GIS', 'a system for storing and analysing spatial data', 'mapping utilities, land and services'),
    c('Remote sensing', 'collecting data without physical contact, often by satellite', 'monitoring land use and crops'),
    c('BOD', 'a measure of organic pollution load in water', 'judging sewage treatment needs'),
    c('Sewage treatment', 'removing contaminants from wastewater', 'protecting rivers and public health'),
    c('Sustainability', 'meeting present needs while reducing long-term environmental impact', 'designing green buildings and cities'),
  ],
  chemical: [
    c('Mole', 'the amount of substance containing a fixed number of particles', 'calculating reacting quantities'),
    c('Molarity', 'moles of solute per litre of solution', 'preparing solutions of known concentration'),
    c('Mass balance', 'accounting based on conservation of mass', 'finding unknown stream flow rates'),
    c('Energy balance', 'accounting based on conservation of energy', 'sizing heaters and coolers'),
    c('Reaction rate', 'the change in concentration per unit time', 'predicting how fast a reaction proceeds'),
    c('Catalyst', 'a substance that speeds a reaction by lowering activation energy', 'improving industrial reaction rates'),
    c('Equilibrium', 'the state where forward and reverse reaction rates are equal', 'predicting final reaction composition'),
    c('Distillation', 'separation based on differences in volatility', 'purifying liquids and refining crude oil'),
    c('Absorption', 'removing a gas component by dissolving it in a liquid', 'cleaning industrial gas streams'),
    c('Adsorption', 'accumulation of molecules on a solid surface', 'removing impurities with activated carbon'),
    c('Evaporation', 'conversion of liquid into vapour', 'concentrating solutions'),
    c('Drying', 'removing moisture from a solid material', 'preserving products and reducing weight'),
    c('Filtration', 'separating solids from fluid using a porous medium', 'clarifying liquids'),
    c('Heat exchanger', 'equipment that transfers heat between two fluids', 'heating or cooling process streams'),
    c('Reactor', 'a vessel in which a chemical reaction is carried out', 'producing chemicals at scale'),
    c('Conversion', 'the fraction of reactant transformed in a reaction', 'measuring reactor performance'),
    c('Selectivity', 'the fraction of reacted material forming the desired product', 'reducing unwanted by-products'),
    c('Yield', 'product obtained compared with the theoretical maximum', 'judging process efficiency'),
    c('pH', 'a scale that measures acidity or alkalinity', 'controlling water and process chemistry'),
    c('Viscosity', 'the resistance of a fluid to flow', 'selecting pumps and pipelines'),
  ],
  maths: [
    c('Function', 'a relation that assigns exactly one output to each input', 'modelling how one quantity depends on another'),
    c('Derivative', 'the rate of change of a function', 'finding velocity and slopes of curves'),
    c('Integral', 'accumulation of a quantity, often area under a curve', 'finding total distance or area'),
    c('Limit', 'the value a function approaches as input approaches a point', 'defining continuity and derivatives'),
    c('Matrix', 'a rectangular array of numbers arranged in rows and columns', 'solving systems of equations'),
    c('Determinant', 'a scalar value associated with a square matrix', 'checking whether a matrix is singular'),
    c('Vector', 'a quantity with both magnitude and direction', 'representing force and velocity'),
    c('Probability', 'a measure of likelihood between 0 and 1', 'predicting chance of events'),
    c('Mean', 'the arithmetic average of a set of values', 'summarising typical performance'),
    c('Variance', 'the average squared deviation from the mean', 'measuring spread of data'),
    c('Standard deviation', 'the square root of variance', 'expressing spread in original units'),
    c('Set', 'a collection of distinct objects', 'grouping elements for logical operations'),
    c('Relation', 'an association between elements of sets', 'modelling connections such as less-than'),
    c('Graph', 'a structure of vertices connected by edges', 'modelling networks and routes'),
    c('Tree', 'a connected graph with no cycles', 'representing hierarchies without loops'),
    c('Permutation', 'an ordered arrangement of objects', 'counting possible rankings'),
    c('Combination', 'an unordered selection of objects', 'counting possible teams or groups'),
    c('Eigenvalue', 'a scalar by which a matrix scales a special vector', 'analysing vibration and data directions'),
    c('Differential equation', 'an equation involving derivatives of a function', 'modelling growth, motion and circuits'),
    c('Fourier transform', 'a representation of a signal by its frequency components', 'analysing signals and images'),
  ],
  science: [
    c('Atom', 'the smallest unit of an element retaining its chemical properties', 'understanding matter and reactions'),
    c('Molecule', 'two or more atoms bonded together', 'describing substances such as water'),
    c('Acid', 'a substance that donates protons or lowers pH', 'explaining sour taste and reactions with metals'),
    c('Base', 'a substance that accepts protons or raises pH', 'neutralising acids'),
    c('Oxidation', 'loss of electrons by a substance', 'explaining rusting and combustion'),
    c('Reduction', 'gain of electrons by a substance', 'extracting metals from ores'),
    c('Energy', 'the capacity to do work', 'comparing fuels and machines'),
    c('Momentum', 'mass multiplied by velocity', 'analysing collisions'),
    c('Wave', 'a disturbance that transfers energy without transferring matter', 'explaining sound and light travel'),
    c('Frequency', 'the number of cycles completed per second', 'specifying pitch and AC supply'),
    c('Wavelength', 'the distance between two corresponding points of a wave', 'classifying light and radio waves'),
    c('Refraction', 'bending of a wave when its speed changes between media', 'explaining lenses and apparent depth'),
    c('Interference', 'superposition of waves producing reinforcement or cancellation', 'explaining bright and dark fringes'),
    c('Electric charge', 'the property responsible for electromagnetic interaction', 'explaining attraction and repulsion'),
    c('Magnetic field', 'a region where magnetic forces act on charges or magnets', 'designing motors and generators'),
    c('Semiconductor', 'a material with conductivity between conductor and insulator', 'making diodes and transistors'),
    c('Polymer', 'a long-chain material made of repeating units', 'making plastics and fibres'),
    c('Corrosion', 'degradation of a material by reaction with its environment', 'protecting steel from rust'),
    c('Hardness', 'resistance of a material to indentation or scratching', 'selecting cutting and wear-resistant materials'),
    c('Density', 'mass per unit volume of a substance', 'comparing how heavy materials are for their size'),
  ],
  management: [
    c('Planning', 'deciding goals and actions for the future', 'preparing a project schedule and budget'),
    c('Organising', 'arranging people, structure and resources to do work', 'assigning roles in a team'),
    c('Leadership', 'influencing people towards achieving goals', 'guiding a project team'),
    c('Motivation', 'the drive that influences behaviour and effort', 'improving employee performance'),
    c('Quality management', 'coordinated activities to meet quality requirements', 'reducing defects in products and services'),
    c('Inventory', 'stored materials, parts or finished products', 'balancing availability against storage cost'),
    c('Break-even point', 'the level where total revenue equals total cost', 'deciding minimum sales needed'),
    c('Critical path', 'the longest path that determines project duration', 'finding activities that cannot be delayed'),
    c('Risk', 'an uncertain event that can affect objectives', 'preparing backup plans'),
    c('Stakeholder', 'a person or group affected by or interested in a project', 'collecting requirements and approvals'),
    c('Budget', 'a plan of expected income and expenditure', 'controlling project spending'),
    c('Marketing', 'activities that understand customer needs and create value', 'promoting a product to the right audience'),
    c('Supply chain', 'the flow of goods, services and information from supplier to customer', 'delivering products on time'),
    c('Productivity', 'output produced per unit of input', 'comparing efficiency of teams or machines'),
    c('Benchmarking', 'comparing performance with best practice', 'finding improvement targets'),
    c('KPI', 'a key performance indicator used to measure progress', 'tracking sales, quality or delivery performance'),
    c('Forecasting', 'predicting future demand or conditions from data', 'planning stock and capacity'),
    c('Scheduling', 'assigning times and resources to activities', 'avoiding clashes in production or classes'),
    c('Procurement', 'acquiring goods and services from suppliers', 'buying materials for a project'),
    c('Ethics', 'moral principles that guide conduct', 'making fair and honest business decisions'),
  ],
  general: [
    c('Design', 'creating a purposeful solution that meets requirements', 'developing a product or system'),
    c('Prototype', 'a preliminary model used for testing an idea', 'checking a concept before full production'),
    c('Specification', 'a detailed statement of requirements', 'telling a supplier exactly what is needed'),
    c('Standard', 'an agreed technical requirement or practice', 'ensuring safety and compatibility'),
    c('Calibration', 'comparing and adjusting an instrument against a known reference', 'keeping measurements accurate'),
    c('Measurement', 'quantifying a physical property with an instrument', 'recording temperature, length or pressure'),
    c('Accuracy', 'closeness of a measurement to the true value', 'judging instrument correctness'),
    c('Precision', 'closeness of repeated measurements to each other', 'judging measurement repeatability'),
    c('Efficiency', 'the ratio of useful output to total input', 'comparing machines and processes'),
    c('Safety', 'freedom from unacceptable risk of harm', 'preventing accidents at work'),
    c('Reliability', 'the ability to perform required functions for a stated time', 'choosing equipment that rarely fails'),
    c('Maintainability', 'the ease of restoring equipment to working condition', 'designing machines that are easy to repair'),
    c('Sustainability', 'meeting needs while reducing long-term environmental impact', 'designing responsible products and cities'),
    c('Optimisation', 'finding the best solution under given constraints', 'minimising cost or maximising performance'),
    c('Simulation', 'using a model to imitate the behaviour of a system', 'testing designs without building them first'),
    c('Documentation', 'records that describe design, process or operation', 'helping others operate and maintain a system'),
    c('Teamwork', 'coordinated effort by a group towards a shared goal', 'completing projects together'),
    c('Communication', 'exchange of information between people or systems', 'sharing requirements and results clearly'),
    c('Innovation', 'a new and useful idea, method or product', 'improving existing solutions'),
    c('Quality', 'the degree to which requirements are met', 'delivering work that satisfies users'),
  ],
};

const BANK_RULES = [
  [/mathematics|discrete|probability|statistical/i, 'maths'],
  [/physics|chemistry|material science|green chemistry/i, 'science'],
  [/machine learning|deep learning|artificial intelligence|data mining|data science|data visualization|big data|computer vision|natural language|generative ai|reinforcement|mlops|business analytics|image processing/i, 'dataAi'],
  [/web technology|mobile app|cyber security|information security|e-commerce/i, 'webSecurity'],
  [/operating systems|database|computer networks|distributed systems|cloud computing|blockchain|internet of things|compiler|theory of computation/i, 'systems'],
  [/programming|data structures|algorithms|oop|python|software engineering/i, 'programming'],
  [/communication|antenna|wireless|satellite|optical|rf & microwave|5g|signals/i, 'communications'],
  [/digital|analog|electronic|vlsi|embedded|microcontroller|microprocessor|biomedical|smart sensors|control systems/i, 'electronics'],
  [/electrical|power|electric vehicles|energy management|renewable|smart grid|facts|switchgear|high voltage|electromagnetic|network theory/i, 'electrical'],
  [/thermodynamics|fluid|heat transfer|ic engines|refrigeration/i, 'thermal'],
  [/manufacturing|production technology|cad\/cam|additive|industrial automation|maintenance|quality/i, 'manufacturing'],
  [/bridge|building materials|concrete|earthquake|foundation|geotechnical|rcc|steel structures|structural|strength of materials/i, 'civilStructural'],
  [/surveying|hydrology|water resources|traffic|transportation|urban|smart cities|gis|environmental|green buildings|estimation|construction management/i, 'civilInfra'],
  [/chemical|biochemical|mass transfer|transport phenomena|polymer|petrochemical|process|mechanical operations/i, 'chemical'],
  [/management|project management|industrial engineering/i, 'management'],
  [/machine|mechanical|robotics|mechatronics|automobile|theory of machines|finite element|engineering graphics/i, 'mechanical'],
];

export function conceptBankForSubject(subject) {
  const name = String(subject || '');
  for (const [pattern, bank] of BANK_RULES) {
    if (pattern.test(name)) return CONCEPT_BANKS[bank];
  }
  return CONCEPT_BANKS.general;
}

const slugify = (value) => String(value || 'subject').toLowerCase().trim()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'subject';

const hashText = (value) => {
  let h = 2166136261;
  const text = String(value || '');
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const primaryOccurrence = (() => {
  const map = new Map();
  for (const [department, info] of Object.entries(QUIZ_CATALOG)) {
    for (const [semester, subjects] of Object.entries(info.semesters)) {
      for (const subject of subjects) {
        if (!map.has(subject)) map.set(subject, { department, semester: Number(semester) });
      }
    }
  }
  return map;
})();

function optionsWithCorrect(correct, distractors, correctIndex) {
  const options = [...new Set(distractors.filter(x => x && x !== correct))].slice(0, 3);
  options.splice(Math.max(0, Math.min(3, correctIndex)), 0, correct);
  return options;
}

// Generate `count` clearly-labelled sample MCQs for one subject. Concepts
// rotate deterministically by subject so different subjects in the same
// family do not all start with the same questions; runtime shuffling then
// randomises question order and option order on every attempt.
export function generateSampleQuestions(subject, count, department, semester, startIndex = 0) {
  const bank = conceptBankForSubject(subject);
  const primary = primaryOccurrence.get(subject) || {};
  const offset = hashText(subject) % bank.length;
  const questions = [];
  for (let n = 0; n < count; n++) {
    const i = startIndex + n;
    const concept = bank[(offset + i * 7) % bank.length];
    const others = [5, 9, 14].map(step => bank[(offset + i * 7 + step) % bank.length]);
    const variant = (i + Math.floor(i / bank.length)) % 5;
    const correctIndex = (hashText(`${subject}:${i}`) + i) % 4;
    let question;
    let options;
    if (variant === 0) {
      question = `In ${subject}, what does "${concept.term}" mean?`;
      options = optionsWithCorrect(concept.definition, others.map(x => x.definition), correctIndex);
    } else if (variant === 1) {
      question = `Which concept in ${subject} is described as "${concept.definition}"?`;
      options = optionsWithCorrect(concept.term, others.map(x => x.term), correctIndex);
    } else if (variant === 2) {
      question = `Which ${subject} concept is most relevant for ${concept.purpose}?`;
      options = optionsWithCorrect(concept.term, others.map(x => x.term), correctIndex);
    } else if (variant === 3) {
      question = `Which statement about "${concept.term}" in ${subject} is correct?`;
      options = optionsWithCorrect(
        `${concept.term}: ${concept.definition}`,
        others.map(x => `${concept.term}: ${x.definition}`),
        correctIndex,
      );
    } else {
      question = `A revision note for ${subject} says: "${concept.definition}." Which concept is being described?`;
      options = optionsWithCorrect(concept.term, others.map(x => x.term), correctIndex);
    }
    questions.push({
      id: `sample-${slugify(subject)}-${i + 1}`,
      department: department || primary.department || 'All',
      subject,
      board: 'Both',
      semester: Number(semester) || primary.semester || null,
      question,
      options,
      correct_index: options.indexOf(
        variant === 0 ? concept.definition
          : variant === 3 ? `${concept.term}: ${concept.definition}`
            : concept.term,
      ),
      explanation: `${concept.term}: ${concept.definition}.`,
      difficulty: ['easy', 'medium', 'hard'][i % 3],
      published: true,
      is_sample: true,
      is_generated_sample: true,
    });
  }
  return questions;
}

const questionKey = (q) => String(q?.question || '').trim().toLowerCase().replace(/\s+/g, ' ');

// Merge real DB/admin questions with the local sample bank and expand every
// known subject (catalogue + any custom admin subject) to at least 40
// questions, so a 20-question subject quiz can change completely on requiz.
export function expandQuizQuestionBank(questions = []) {
  const deduped = [];
  const seen = new Set();
  for (const q of questions || []) {
    if (!q?.question || !q?.subject) continue;
    const key = questionKey(q);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push({ ...q, options: Array.isArray(q.options) ? q.options : [] });
  }
  const counts = new Map();
  const firstSeen = new Map();
  for (const q of deduped) {
    counts.set(q.subject, (counts.get(q.subject) || 0) + 1);
    if (!firstSeen.has(q.subject)) firstSeen.set(q.subject, q);
  }
  const subjects = [...new Set([...QUIZ_SUBJECTS, ...counts.keys()])];
  const generated = [];
  for (const subject of subjects) {
    const existing = counts.get(subject) || 0;
    const needed = QUIZ_SAMPLE_BANK_PER_SUBJECT - existing;
    if (needed <= 0) continue;
    const first = firstSeen.get(subject);
    for (const q of generateSampleQuestions(subject, needed, first?.department, first?.semester, existing)) {
      const key = questionKey(q);
      if (seen.has(key)) continue;
      seen.add(key);
      generated.push(q);
    }
  }
  return [...deduped, ...generated];
}

export const expandedSeedQuizQuestions = expandQuizQuestionBank(seedQuizQuestions);

export function shuffleArray(values) {
  const arr = [...values];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function shuffleQuestionOptions(question) {
  const options = Array.isArray(question.options) ? question.options : [];
  const order = shuffleArray(options.map((_, index) => index));
  return {
    ...question,
    original_id: question.original_id || question.id,
    options: order.map(index => options[index]),
    correct_index: order.indexOf(Number(question.correct_index) || 0),
    option_order: order,
  };
}

// Pick a random set, preferring questions that were not in the previous set.
// With the 40-question sample bank and 20-question attempts, a requiz gets a
// completely different set; repeats are only used when the pool is too small.
export function randomQuizSet(pool, count = QUIZ_QUESTIONS_PER_ATTEMPT, previousIds = []) {
  const unique = [];
  const seen = new Set();
  for (const q of pool || []) {
    if (!q || q.published === false) continue;
    const key = String(q.id || questionKey(q));
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(q);
  }
  const previous = new Set((previousIds || []).map(String));
  const unseen = shuffleArray(unique.filter(q => !previous.has(String(q.id))));
  const repeated = shuffleArray(unique.filter(q => previous.has(String(q.id))));
  const selected = [...unseen, ...repeated].slice(0, count);
  return shuffleArray(selected).map(shuffleQuestionOptions);
}

const LAST_SETS_KEY = 'sh_quiz_last_sets_v2';

export function readLastQuizSet(key) {
  try {
    const all = JSON.parse(localStorage.getItem(LAST_SETS_KEY) || '{}');
    return Array.isArray(all[key]) ? all[key] : [];
  } catch {
    return [];
  }
}

export function rememberQuizSet(key, questions) {
  try {
    const all = JSON.parse(localStorage.getItem(LAST_SETS_KEY) || '{}');
    all[key] = (questions || []).map(q => String(q.original_id || q.id));
    localStorage.setItem(LAST_SETS_KEY, JSON.stringify(all));
  } catch {
    // Storage can be unavailable in private mode; randomisation still works.
  }
}
