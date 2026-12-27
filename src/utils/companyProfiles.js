/**
 * Curated business descriptions ("what the company does") for major India (Nifty 100 + ETFs)
 * and US (Nasdaq 100 + S&P 500 leaders) equities, plus a unified resolver that prioritizes
 * bespoke per-holding research summaries stored in SQLite before falling back cleanly.
 *
 * Pure ES module (no DOM/JSX) so both frontend and eval tests import it directly.
 */
import { isUsHolding } from './format.js';

export const IN_COMPANY_PROFILES = {
  // --- India: Nifty 50 ---
  RELIANCE: 'India’s largest private conglomerate spanning oil-to-chemicals refining (Jamnagar), Jio telecom & digital services, Reliance Retail (grocery, fashion, electronics), and new energy.',
  HDFCBANK: 'India’s largest private-sector bank offering retail & corporate banking, home loans, credit cards, wealth management, and treasury services nationwide.',
  BHARTIARTL: 'Leading telecom operator providing 4G/5G mobile, broadband (Airtel Xstream), DTH, enterprise connectivity, and digital payments across India and Africa.',
  ICICIBANK: 'Major Indian private-sector bank with strong retail lending, corporate banking, digital platforms (iMobile), and insurance/AMC subsidiaries.',
  SBIN: 'State Bank of India is the country’s largest public-sector bank, commanding leading shares in deposits, home loans, corporate credit, and rural banking.',
  TCS: 'Tata Consultancy Services is India’s largest IT services and consulting firm, delivering cloud transformation, enterprise software, AI, and managed services globally.',
  BAJFINANCE: 'India’s largest diversified non-banking financial company (NBFC), specializing in consumer durable financing, personal loans, SME credit, mortgages, and digital lending.',
  LT: 'Larsen & Toubro is India’s premier engineering, procurement, and construction (EPC) conglomerate across infrastructure, heavy engineering, defense, and IT services.',
  KOTAKBANK: 'Full-service Indian private bank and financial group spanning commercial banking, investment banking, wealth management, broking, and life insurance.',
  HINDUNILVR: 'India’s largest FMCG company (Unilever subsidiary) selling home care, beauty, personal care, and packaged food brands such as Surf Excel, Dove, and Brooke Bond.',
  SUNPHARMA: 'India’s largest pharmaceutical company and a global leader in specialty dermatology, ophthalmology, and generic formulations across the US and emerging markets.',
  AXISBANK: 'Third-largest Indian private-sector bank offering retail loans, corporate banking, credit cards, treasury, and wealth solutions with a wide domestic branch network.',
  INFY: 'Infosys is a global IT consulting and digital services leader helping enterprises modernize cloud infrastructure, ERP systems, data analytics, and generative AI.',
  MARUTI: 'India’s largest passenger-vehicle manufacturer (Suzuki subsidiary), leading domestic small cars, compact SUVs, CNG vehicles, and export shipments.',
  ADANIPORTS: 'India’s largest commercial port operator and integrated transport utility managing container terminals, dry cargo ports, logistics parks, and rail freight.',
  'M&M': 'Mahindra & Mahindra leads India’s farm tractor market and utility SUVs (Scorpio, XUV, Thar), alongside IT (Tech Mahindra) and financial services.',
  TITAN: 'Tata Group lifestyle leader dominating organized Indian jewelry (Tanishq, CaratLane), watches (Titan, Fastrack), eyewear, and ethnic wear.',
  HCLTECH: 'Global IT services and engineering R&D provider specializing in digital engineering, hybrid cloud, cybersecurity, and enterprise software products.',
  ITC: 'Diversified Indian conglomerate spanning cigarettes, packaged foods & personal care (Aashirvaad, Sunfeast), paperboards, agri-business, and IT.',
  ETERNAL: 'Formerly Zomato; consumer internet group operating Zomato food delivery, Blinkit quick-commerce, Hyperpure B2B restaurant supplies, and District ticketing.',
  ULTRACEMCO: 'Aditya Birla Group flagship and India’s largest grey cement, white cement, and ready-mix concrete manufacturer.',
  ADANIENT: 'Adani Group’s flagship business incubator building airports, roads, data centers (AdaniConneX), green hydrogen, solar manufacturing, and copper smelting.',
  JSWSTEEL: 'One of India’s largest integrated steel producers manufacturing flat and long steel products for automotive, construction, appliances, and infrastructure.',
  BEL: 'Bharat Electronics is a Navratna defense PSU manufacturing radar systems, electronic warfare suites, avionics, tactical communications, and missile electronics.',
  NTPC: 'India’s largest power generation utility operating coal, gas, hydro, and rapidly expanding utility-scale solar and wind renewable plants.',
  BAJAJFINSV: 'Financial services holding company of the Bajaj Group, owning majority stakes in Bajaj Finance, Bajaj Allianz General Insurance, and Bajaj Allianz Life.',
  'BAJAJ-AUTO': 'Leading Indian two-wheeler and three-wheeler manufacturer (Pulsar, Chetak EV, KTM/Triumph partnerships) and India’s largest motorcycle exporter.',
  ONGC: 'Oil & Natural Gas Corporation is India’s largest state-owned upstream crude oil and natural gas exploration and production company.',
  NESTLEIND: 'Indian packaged-food and beverage leader behind Maggi noodles, Nescafé, KitKat, Milkmaid, and infant nutrition products.',
  POWERGRID: 'India’s central state-owned electricity transmission utility operating the bulk of the country’s high-voltage interstate grid and telecom fiber network.',
  ASIANPAINT: 'India’s largest decorative and industrial coatings company, expanding into waterproofing, adhesives, bath fittings, and home décor services.',
  COALINDIA: 'World’s largest state-owned coal producer supplying over 75% of India’s thermal coal output for power utilities and core industries.',
  EICHERMOT: 'Maker of iconic Royal Enfield mid-size motorcycles globally and commercial trucks/buses via its VE Commercial Vehicles joint venture with Volvo.',
  INDIGO: 'InterGlobe Aviation operates IndiGo, India’s largest airline by domestic passenger market share, running a high-utilization low-cost narrowbody fleet.',
  GRASIM: 'Aditya Birla Group flagship producing viscose staple fiber, caustic soda, specialty chemicals, and Birla Opus decorative paints, while holding UltraTech Cement.',
  SHRIRAMFIN: 'India’s largest retail NBFC in commercial-vehicle financing, also offering passenger-vehicle, two-wheeler, gold, and MSME loans.',
  HINDALCO: 'Aditya Birla Group metals powerhouse operating integrated aluminum and copper businesses in India plus Novelis, the world’s largest aluminum recycler and roller.',
  TATASTEEL: 'One of the world’s most geographically diversified steelmakers with major integrated plants in India (Jamshedpur, Kalinganagar) and downstream operations in Europe.',
  TECHM: 'Mahindra Group IT services firm specializing in telecom network transformation, 5G engineering, enterprise applications, and business process services.',
  SBILIFE: 'Leading Indian private life insurer (SBI backed) distributing protection, ULIP, and savings policies through SBI’s vast bank-assurance network.',
  TRENT: 'Tata Group retail powerhouse operating fast-growing apparel chains Westside and Zudio, plus Star Bazaar grocery stores.',
  BSE: 'Asia’s oldest stock exchange operating equity, equity derivatives, currency, mutual-fund distribution (StAR MF), and SME listing platforms.',
  JIOFIN: 'Jio Financial Services (demerged from Reliance) builds consumer lending, payments bank, insurance broking, and a BlackRock asset-management joint venture.',
  APOLLOHOSP: 'India’s largest integrated healthcare provider operating multi-specialty hospitals, Apollo Pharmacy retail stores, diagnostics, and Apollo 24|7 telehealth.',
  HDFCLIFE: 'Major Indian private life insurance company offering term protection, annuities, retirement plans, and market-linked savings products.',
  CIPLA: 'Leading Indian pharma company known for respiratory inhalers, chronic therapies, and affordable generic medicines across India, the US, and South Africa.',
  DRREDDY: 'Multinational Indian pharmaceutical firm developing complex generics, biosimilars, active pharmaceutical ingredients (APIs), and OTC wellness brands.',
  TATACONSUM: 'Tata Group FMCG company owning Tata Tea, Tetley, Tata Salt, Tata Sampann pulses/spices, NourishCo beverages, and the Tata Starbucks joint venture.',
  MAXHEALTH: 'Leading North & West India super-specialty hospital chain focused on oncology, cardiac sciences, transplants, and high-acuity tertiary care.',
  TMPV: 'Tata Motors Passenger Vehicles manufactures India’s electric and ICE passenger cars & SUVs (Nexon, Punch, Harrier) alongside Jaguar Land Rover globally.',
  TATAMOTORS: 'Global automaker spanning Tata passenger & electric vehicles in India, commercial trucks/buses, and luxury British marque Jaguar Land Rover (JLR).',

  // --- India: Nifty Next 50 & Key Large Caps ---
  ADANIPOWER: 'India’s largest private thermal power producer operating ultra-supercritical coal power plants supplying long-term PPAs across Indian states.',
  HAL: 'Hindustan Aeronautics is India’s state-owned aerospace and defense prime building Tejas fighters, Prachand/Dhruv helicopters, aero-engines, and MRO services.',
  DIVISLAB: 'World-leading Indian manufacturer of generic active pharmaceutical ingredients (APIs), custom synthesis for Big Pharma, and nutraceutical carotenoids.',
  DMART: 'Avenue Supermarts runs DMart, an everyday-low-price Indian hypermarket chain selling groceries, staples, home essentials, and general merchandise.',
  HINDZINC: 'Vedanta subsidiary and one of the world’s largest integrated zinc, lead, and silver mining and smelting companies.',
  TVSMOTOR: 'Major Indian manufacturer of motorcycles (Apache), scooters (Jupiter, iQube EV), mopeds, and three-wheelers with strong exports across Africa and LatAm.',
  IOC: 'Indian Oil Corporation is India’s largest state-owned oil refiner and fuel marketer operating refineries, pipelines, petrol pumps, and Indane LPG.',
  DLF: 'India’s largest publicly listed real-estate developer, dominant in luxury residential townships in NCR (Gurugram) and prime commercial office parks (DCCDL).',
  TORNTPHARM: 'Branded generic pharmaceutical company with strong chronic-therapy franchises in cardiology, CNS, and gastro across India, Germany, and Brazil.',
  WIPRO: 'Global Indian IT consulting, cloud infrastructure, cybersecurity, and engineering services provider serving Fortune 500 enterprises.',
  ADANIGREEN: 'India’s largest utility-scale renewable energy developer building solar, wind, and hybrid power parks, including the Khavda gigawatt complex.',
  SOLARINDS: 'Global manufacturer of industrial explosives, initiating systems, and high-energy defense ammunition, rockets, and loitering munitions.',
  MOTHERSON: 'Samvardhana Motherson is a global tier-1 automotive supplier producing wiring harnesses, rearview mirrors, polymer modules, and aerospace parts.',
  BOSCHLTD: 'Indian subsidiary of Robert Bosch supplying automotive powertrain systems, fuel injection, mobility electronics, power tools, and industrial technology.',
  PNB: 'Punjab National Bank is India’s second-largest public-sector bank serving retail, MSME, agriculture, and corporate borrowers nationwide.',
  PIDILITIND: 'Dominant Indian manufacturer of consumer & industrial adhesives (Fevicol), sealants (Dr. Fixit), waterproofing, and arts & crafts products.',
  ADANIENSOL: 'Adani Energy Solutions operates private high-voltage power transmission lines, Mumbai electricity distribution, and nationwide smart-metering rollouts.',
  ABB: 'ABB India delivers electrification switchgear, industrial drives, motors, robotics, and process-automation systems for factories, data centers, and grids.',
  TMCV: 'Tata Motors Commercial Vehicles is India’s largest maker of heavy, medium, and light commercial trucks, buses, and electric transit fleets.',
  HYUNDAI: 'Hyundai Motor India is the country’s second-largest passenger-vehicle maker behind popular SUVs and hatchbacks like Creta, Venue, and i20.',
  UNIONBANK: 'Major Indian public-sector bank offering retail banking, MSME loans, corporate lending, and treasury operations across India.',
  BANKBARODA: 'Large Indian state-owned bank with broad domestic retail/corporate franchises and one of the widest international branch footprints among Indian PSBs.',
  CHOLAFIN: 'Murugappa Group NBFC specializing in commercial/passenger vehicle finance, loans against property (LAP), home loans, and SME lending.',
  VBL: 'Varun Beverages is one of PepsiCo’s largest global franchise bottlers, producing and distributing carbonated drinks, juices, and Sting across India and Africa.',
  TATACAP: 'Tata Capital is the Tata Group’s diversified NBFC providing retail, SME, corporate, housing finance, and wealth distribution services.',
  POWERINDIA: 'Hitachi Energy India manufactures high-voltage transformers, HVDC systems, switchgear, and grid-automation technology for India’s energy transition.',
  SIEMENS: 'Siemens India provides industrial automation, electrification, smart building infrastructure, and railway mobility engineering solutions.',
  ZYDUSLIFE: 'Integrated Indian pharmaceutical company manufacturing US/India generics, specialty therapies, biosimilars, vaccines, and consumer wellness products.',
  BAJAJHLDNG: 'Bajaj Holdings & Investment serves as the promoter holding and investment vehicle owning large strategic stakes in Bajaj Auto and Bajaj Finserv.',
  CGPOWER: 'Murugappa Group industrial engineering firm making power transformers, switchgear, industrial motors, railway traction systems, and OSAT semiconductors.',
  BPCL: 'Bharat Petroleum is a state-owned oil refiner and retail fuel marketer operating major refineries, Bharatgas LPG, and highway fuel stations.',
  LTM: 'LTIMindtree (L&T Group) is a top-tier Indian IT services firm focused on cloud engineering, data analytics, SAP/Salesforce, and digital transformation.',
  GAIL: 'India’s largest state-owned natural gas transmission and marketing utility operating cross-country gas pipelines, LNG terminals, and petrochemicals.',
  IDEA: 'Vodafone Idea is an Indian telecom service provider offering 4G/5G mobile voice, data, and enterprise connectivity nationwide.',
  CUMMINSIND: 'Leading manufacturer of diesel and natural-gas power-generation gensets, industrial engines, and data-center backup power systems in India.',
  BRITANNIA: 'Iconic Indian bakery and dairy company behind Good Day, Marie Gold, Tiger, Bourbon, cakes, rusks, and cheese.',
  HDFCAMC: 'One of India’s largest mutual-fund asset managers managing equity, debt, hybrid, and passive funds for retail and institutional investors.',
  CANBK: 'Canara Bank is a major Indian public-sector bank serving retail, agriculture, MSME, and corporate customers across urban and rural India.',
  JINDALSTEL: 'Jindal Steel & Power is an integrated Indian steel producer specializing in rails, structural beams, plates, and captive thermal power.',
  POLYCAB: 'India’s largest wires and cables manufacturer, also selling fast-moving electrical goods (fans, lighting, switches) and executing EPC power projects.',
  TATAPOWER: 'Integrated Tata Group power utility spanning solar/wind generation, solar rooftop & module manufacturing, EV charging, and urban power distribution.',
  PFC: 'Power Finance Corporation is India’s largest state-owned NBFC dedicated to financing power generation, transmission, distribution, and renewable projects.',
  IRFC: 'Indian Railway Finance Corporation is the dedicated financing arm of Indian Railways, leasing rolling stock and funding rail infrastructure.',
  MUTHOOTFIN: 'India’s largest gold-loan NBFC lending against household gold jewelry through an extensive pan-India branch network.',
  GODREJCP: 'Godrej Consumer Products is an Indian FMCG leader in household insecticides (Goodknight), soaps, hair color, and air care across India, Indonesia, and Africa.',
  VEDL: 'Vedanta is a diversified Indian natural-resources producer spanning zinc, aluminum, oil & gas (Cairn), iron ore, copper, and commercial power.',
  AMBUJACEM: 'Adani Group’s major Indian cement producer (alongside subsidiary ACC) supplying residential, commercial, and infrastructure construction nationwide.',
  MAZDOCK: 'Mazagon Dock Shipbuilders is India’s premier defense shipyard constructing stealth destroyers, frigates, and Scorpene-class submarines for the Indian Navy.',
  // Common Indian ETFs
  NIFTYBEES: 'Nippon India ETF Nifty 50 BeES — passively tracks the Nifty 50 Total Return Index of India’s 50 largest NSE-listed blue-chip companies.',
  GOLDBEES: 'Nippon India ETF Gold BeES — passively tracks domestic physical gold prices (99.5% purity) as an inflation and currency hedge.',
  BANKBEES: 'Nippon India ETF Nifty Bank BeES — tracks the 12 most liquid large-cap Indian private and public-sector banks.',
  JUNIORBEES: 'Nippon India ETF Nifty Next 50 BeES — tracks the Nifty Next 50 index of emerging large-cap Indian companies.',
  ITBEES: 'Nippon India ETF Nifty IT — tracks India’s top listed IT services and software exporters.',
};

export const US_COMPANY_PROFILES = {
  // --- US: Nasdaq 100 & S&P 500 Leaders ---
  HAL: 'Halliburton is one of the world’s largest oilfield services companies providing drilling, completion, and reservoir engineering solutions globally.',
  AAPL: 'Apple designs consumer devices (iPhone, Mac, iPad, Watch, AirPods) tightly integrated with high-margin Services (App Store, iCloud, Apple Pay, TV+).',
  MSFT: 'Microsoft leads enterprise software and cloud infrastructure with Azure, Microsoft 365, Windows, LinkedIn, GitHub, and Copilot enterprise AI.',
  NVDA: 'NVIDIA is the world’s dominant designer of AI GPUs, CUDA software, and high-speed data-center networking powering hyperscale AI training and inference.',
  GOOGL: 'Alphabet (Class A) is the parent of Google Search, YouTube, Android, Chrome, Google Cloud, and DeepMind AI, monetizing primarily via digital advertising and cloud.',
  GOOG: 'Alphabet (Class C) is the parent of Google Search, YouTube, Android, Chrome, Google Cloud, and DeepMind AI, monetizing primarily via digital advertising and cloud.',
  AMZN: 'Amazon operates the world’s largest e-commerce marketplace and logistics network alongside AWS, the leading global cloud-computing platform, plus high-growth digital ads.',
  META: 'Meta Platforms operates Facebook, Instagram, WhatsApp, and Threads serving 3B+ daily users via targeted advertising while investing heavily in Llama AI and Reality Labs.',
  TSLA: 'Tesla designs and manufactures battery electric vehicles (Model 3/Y/Cybertruck), utility-scale Megapack energy storage, solar, and autonomous driving / robotics software.',
  AVGO: 'Broadcom is a mega-cap semiconductor and infrastructure software leader supplying custom AI accelerators (XPUs), Ethernet switching silicon, and VMware enterprise software.',
  AMD: 'Advanced Micro Devices designs EPYC data-center CPUs, Instinct AI GPUs, Ryzen PC processors, and Xilinx adaptive FPGAs.',
  ASML: 'Dutch semiconductor-equipment monopoly and the world’s sole supplier of extreme ultraviolet (EUV) lithography machines used to fabricate cutting-edge microchips.',
  MU: 'Micron Technology manufactures DRAM, high-bandwidth memory (HBM for AI servers), and NAND flash storage chips globally.',
  NFLX: 'Netflix is the world’s leading subscription video-on-demand streaming platform producing original series, films, live events, and an expanding ad-supported tier.',
  COST: 'Costco operates membership-only warehouse clubs selling high-turnover groceries, Kirkland Signature private-label goods, and fuel at razor-thin markups.',
  WMT: 'Walmart is the world’s largest omnichannel retailer operating supercenters, Sam’s Club, grocery e-commerce, Flipkart, and fast-growing Walmart Connect retail media.',
  PLTR: 'Palantir builds enterprise AI and data-integration platforms (Foundry, Gotham, AIP) used by defense agencies and global corporations for operational decision-making.',
  CSCO: 'Cisco Systems supplies enterprise networking routers, switches, Wi-Fi, observability (Splunk), and cybersecurity hardware & subscriptions.',
  PANW: 'Palo Alto Networks is a leading global cybersecurity platform offering next-gen firewalls, zero-trust cloud security, and AI-driven security operations.',
  CRWD: 'CrowdStrike delivers cloud-native endpoint, identity, and workload cybersecurity through its unified Falcon AI platform.',
  FTNT: 'Fortinet provides integrated network security appliances (FortiGate), SD-WAN, and cybersecurity software for enterprises and service providers.',
  INTC: 'Intel designs x86 PC and server processors while building a domestic US semiconductor foundry business.',
  TXN: 'Texas Instruments is the largest maker of analog and embedded-processing chips serving industrial automation, automotive, and electronics.',
  AMAT: 'Applied Materials supplies wafer-fabrication equipment for deposition, etching, and metrology across leading-edge semiconductor foundries.',
  LRCX: 'Lam Research manufactures critical etch and deposition equipment required to produce 3D NAND, DRAM, and advanced logic chips.',
  KLAC: 'KLA Corporation dominates semiconductor process-control, wafer inspection, and metrology tools that maximize chip-factory yields.',
  QCOM: 'Qualcomm designs Snapdragon mobile, automotive, and edge-AI processors and licenses foundational 5G wireless patents worldwide.',
  ARM: 'Arm Holdings licenses energy-efficient CPU architectures powering nearly all smartphones and a fast-growing share of cloud data-center chips.',
  ADI: 'Analog Devices builds high-performance analog, mixed-signal, and RF semiconductors for industrial, automotive, healthcare, and aerospace systems.',
  MRVL: 'Marvell Technology designs custom AI silicon, optical electro-optics interconnects, and data-center storage & networking semiconductors.',
  SHOP: 'Shopify provides the cloud commerce operating system powering millions of online & omnichannel merchants with storefronts, payments, and fulfillment tools.',
  PEP: 'PepsiCo is a global snacks and beverages powerhouse owning Lay’s, Doritos, Quaker Oats, Pepsi, Gatorade, and Tropicana.',
  TMUS: 'T-Mobile US is a leading American 5G wireless carrier known for nationwide mid-band spectrum leadership and fixed-wireless home broadband.',
  AMGN: 'Amgen is a major biotechnology company developing biologic therapies across oncology, bone health, cardiovascular disease, and inflammation.',
  GILD: 'Gilead Sciences is a biopharmaceutical leader focused on HIV prevention/treatment, viral hepatitis, and oncology cell therapies.',
  ISRG: 'Intuitive Surgical pioneers robotic-assisted minimally invasive surgery via its da Vinci surgical systems and recurring instrument consumables.',
  VRTX: 'Vertex Pharmaceuticals dominates cystic-fibrosis therapeutics and is expanding into CRISPR gene-editing (Casgevy) and non-opioid pain medicines.',
  REGN: 'Regeneron Pharmaceuticals develops monoclonal-antibody medicines including Eylea (ophthalmology) and Dupixent (immunology).',
  MRNA: 'Moderna develops messenger-RNA (mRNA) vaccines and therapeutics targeting infectious diseases, cancer, and rare disorders.',
  SBUX: 'Starbucks operates and licenses the world’s largest specialty coffeehouse chain alongside packaged coffee retail globally.',
  BKNG: 'Booking Holdings runs global online travel platforms Booking.com, Priceline, Agoda, KAYAK, and OpenTable.',
  ABNB: 'Airbnb operates a global two-sided marketplace connecting hosts offering short-term homes, apartments, and experiences with travelers.',
  ADP: 'Automatic Data Processing is a market leader in cloud human-capital management, payroll processing, and HR compliance outsourcing.',
  MAR: 'Marriott International is the world’s largest hotel franchisor and operator spanning luxury and midscale brands like Ritz-Carlton, Sheraton, and Courtyard.',
  LIN: 'Linde is the world’s largest industrial-gases and engineering company supplying oxygen, nitrogen, hydrogen, and specialty gases to industry and healthcare.',
  PDD: 'PDD Holdings operates value-focused e-commerce platforms Pinduoduo in China and Temu internationally.',
  APP: 'AppLovin provides AI-powered mobile-app marketing, ad-mediation (AXON), and monetization software.',
  STX: 'Seagate Technology manufactures high-capacity hard disk drives (HDDs) and mass-capacity storage systems for cloud data centers.',
  WDC: 'Western Digital develops enterprise and consumer hard drives and data-storage platforms for cloud hyperscalers.',
  'BRK.B': 'Berkshire Hathaway is a diversified conglomerate owning GEICO, BNSF Railway, Berkshire Hathaway Energy, manufacturing/retail subsidiaries, and a huge equity portfolio.',
  LLY: 'Eli Lilly is a global pharmaceutical powerhouse leading metabolic health and obesity/diabetes therapies (Mounjaro, Zepbound), oncology, and neuroscience.',
  JPM: 'JPMorgan Chase is the largest US bank across consumer banking (Chase), corporate & investment banking, commercial lending, and asset management.',
  V: 'Visa operates the world’s largest electronic payments network connecting consumers, merchants, and issuing banks across 200+ countries.',
  MA: 'Mastercard runs a global digital payment processing network and value-added fraud, cybersecurity, and analytics services.',
  XOM: 'Exxon Mobil is a mega-cap integrated energy company operating upstream oil & gas production, LNG, refining, and petrochemicals worldwide.',
  CVX: 'Chevron is an integrated global oil, natural gas, LNG, and renewable-fuels energy producer.',
  JNJ: 'Johnson & Johnson focuses on innovative pharmaceuticals (oncology, immunology) and medical technology (MedTech surgical & orthopedic devices).',
  ABBV: 'AbbVie is a research-driven biopharmaceutical company led by immunology blockbusters Skyrizi and Rinvoq, aesthetics (Botox), and neuroscience.',
  MRK: 'Merck & Co. develops innovative medicines and vaccines, led by blockbuster cancer immunotherapy Keytruda and Gardasil.',
  UNH: 'UnitedHealth Group is the largest US healthcare company combining UnitedHealthcare insurance plans with Optum health services, pharmacy care, and analytics.',
  ABT: 'Abbott Laboratories operates diversified medical devices (FreeStyle Libre CGM), diagnostics, nutrition (Ensure), and branded generic medicines.',
  TMO: 'Thermo Fisher Scientific supplies laboratory instruments, reagents, diagnostics, and biopharma contract manufacturing globally.',
  KO: 'The Coca-Cola Company owns a portfolio of 200+ sparkling soft drinks, waters, sports drinks, and teas distributed through global bottling partners.',
  PG: 'Procter & Gamble is a global consumer-staples leader behind Tide, Pampers, Gillette, Oral-B, Ariel, and Head & Shoulders.',
  ORCL: 'Oracle provides mission-critical enterprise databases, Fusion/NetSuite cloud ERP, and rapidly expanding Oracle Cloud Infrastructure (OCI) for AI workloads.',
  CRM: 'Salesforce is the global leader in cloud customer-relationship management (CRM), marketing/service automation, Tableau analytics, and Slack.',
  ADBE: 'Adobe develops industry-standard creative software (Photoshop, Premiere, Firefly AI), Acrobat document cloud, and digital marketing tools.',
  IBM: 'IBM delivers enterprise hybrid-cloud software (Red Hat), AI consulting, and mission-critical mainframe infrastructure.',
  DELL: 'Dell Technologies builds AI-optimized enterprise servers, storage arrays, networking hardware, and commercial PCs.',
  ANET: 'Arista Networks designs ultra-fast cloud and AI data-center Ethernet switches and EOS network operating software.',
  GE: 'GE Aerospace designs, manufactures, and services commercial and military jet engines with decades of high-margin aftermarket maintenance.',
  GEV: 'GE Vernova supplies natural-gas turbines, grid electrification equipment, and wind turbines powering global electricity infrastructure.',
  RTX: 'RTX (formerly Raytheon Technologies) spans Collins Aerospace, Pratt & Whitney jet engines, and Raytheon missile/defense systems.',
  CAT: 'Caterpillar is the world’s largest manufacturer of construction and mining equipment, off-highway engines, and industrial gas turbines.',
  HD: 'The Home Depot is the largest US home-improvement retailer serving DIY homeowners and professional building contractors.',
  MCD: 'McDonald’s franchises and operates the world’s largest quick-service restaurant brand across 40,000+ global locations.',
  DIS: 'The Walt Disney Company operates theme parks & cruises, film studios (Pixar, Marvel, Star Wars), ESPN sports, and Disney+ streaming.',
  BAC: 'Bank of America is a top US financial institution spanning consumer banking, Merrill wealth management, corporate lending, and global markets.',
  WFC: 'Wells Fargo is a major US consumer, mortgage, commercial, and corporate bank.',
  GS: 'Goldman Sachs is a premier global investment bank specializing in M&A advisory, capital markets, institutional trading, and wealth management.',
  MS: 'Morgan Stanley is a global financial leader anchored by its large wealth-management franchise alongside institutional investment banking and trading.',
  AXP: 'American Express operates a closed-loop premium charge/credit card and travel-rewards network serving affluent consumers and corporate clients.',
  C: 'Citigroup is a global bank focused on cross-border institutional treasury services, markets, investment banking, and US branded cards.',
  BLK: 'BlackRock is the world’s largest asset manager, operating iShares ETFs, active/alternative funds, and the Aladdin risk-analytics platform.',
  PM: 'Philip Morris International leads smoke-free nicotine alternatives (IQOS heated tobacco, ZYN pouches) alongside international tobacco brands.',
  VZ: 'Verizon Communications provides US wireless 5G, Fios fiber broadband, and enterprise telecommunications services.',
  NEE: 'NextEra Energy combines Florida Power & Light (regulated utility) with the world’s largest wind, solar, and battery-storage developer.',
  UNP: 'Union Pacific operates one of North America’s premier freight railroad networks linking West Coast ports with the Midwest and Gulf Coast.',
  APH: 'Amphenol manufactures high-speed electronic & fiber-optic connectors, sensors, and antennas for AI data centers, defense, and autos.',
  WMB: 'Williams Companies operates major interstate natural-gas pipelines (Transco) moving roughly one-third of US natural gas.',
  WELL: 'Welltower is a healthcare REIT owning senior housing, post-acute care, and outpatient medical properties across North America and the UK.',
  UBER: 'Uber Technologies operates global ride-hailing mobility, Uber Eats delivery, and freight logistics marketplaces.',
  PYPL: 'PayPal operates global digital wallets, online merchant checkout (Braintree), and Venmo peer-to-peer payments.',
  SPY: 'SPDR S&P 500 ETF Trust — tracks the S&P 500 Index of 500 leading large-cap US public companies.',
  QQQ: 'Invesco QQQ Trust — tracks the Nasdaq-100 Index of the 100 largest non-financial companies listed on Nasdaq.',
};

export const COMPANY_PROFILES = {
  ...IN_COMPANY_PROFILES,
  ...US_COMPANY_PROFILES,
};

const PLACEHOLDER_RE = /^(?:n\/a|na|null|undefined|none|nil|other|unclassified|-|—|–|[+-]?(?:nan|infinity)[%x]?)$/i;

function cleanMetricStr(val) {
  if (val == null || typeof val === 'boolean' || typeof val === 'object' || typeof val === 'symbol') return '';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '';
  const s = String(val).trim();
  return !s || PLACEHOLDER_RE.test(s) ? '' : s;
}

function normalizeSymKey(sym) {
  return String(sym || '')
    .trim()
    .toUpperCase()
    .replace(/\.(IN|NS|BO|US)$/i, '')
    .replace(/-(EQ|BE|BZ|BL|SM)$/i, '');
}

function isGenericSummary(text) {
  if (!text || typeof text !== 'string') return true;
  const s = text.trim();
  if (s.length < 18) return true;
  if (/pending fundamental research|imported from broker/i.test(s)) return true;
  if (/^(Nifty \d+|S&P 500|Nasdaq 100)\b.*\bconstituent \(MCap\b/i.test(s)) return true;
  return false;
}

function cleanDisplayName(stock) {
  const candidates = [stock?.name, stock?.fundamentals?.name, stock?.sym];
  let raw = '';
  for (const c of candidates) {
    const s = typeof c === 'string' ? c.trim() : '';
    if (s && !PLACEHOLDER_RE.test(s)) {
      raw = s;
      break;
    }
  }
  return raw
    .replace(/\s+Common Stock$/i, '')
    .replace(/\s+Class [A-Z]\s+Common Stock$/i, '')
    .replace(/,?\s+Inc\.?$/i, ' Inc.')
    .trim() || String(stock?.sym || '').trim();
}

/**
 * Resolves a rich, non-fabricated "what the company does" profile for any stock/ETF object.
 * Priority:
 *   1) Bespoke holding summary stored in stock.fundamentals.summary (if not a generic template)
 *   2) Curated COMPANY_PROFILES entry for Nifty 100 / top Nasdaq 100 & S&P 500 / ETFs
 *   3) Structured business overview built honestly from real stored sector, industry, index & thesis
 */
export function resolveCompanyProfile(stock) {
  if (!stock || typeof stock !== 'object') return null;
  const sym = String(stock.sym || '').trim().toUpperCase();
  if (!sym) return null;

  const key = normalizeSymKey(sym);
  const dotKey = key.replace(/[-/]/g, '.');
  const f = (stock.fundamentals && typeof stock.fundamentals === 'object') ? stock.fundamentals : {};
  const name = cleanDisplayName(stock);
  const rawSector = typeof stock.sector === 'string' ? stock.sector.trim() : '';
  const rawIndustry = typeof stock.industry === 'string' ? stock.industry.trim() : '';
  const sector = rawSector && !PLACEHOLDER_RE.test(rawSector) ? rawSector : '';
  const industry = rawIndustry && !PLACEHOLDER_RE.test(rawIndustry) ? rawIndustry : '';
  const isUs = isUsHolding(stock);
  const exch = String(stock.exch || (isUs ? 'US' : 'NSE')).trim().toUpperCase();
  const mcap = cleanMetricStr(f.mcap);
  const rawSummary = typeof f.summary === 'string' ? f.summary.trim() : '';

  const marketProfiles = isUs ? US_COMPANY_PROFILES : IN_COMPANY_PROFILES;
  let about = '';
  let extraSnapshot = '';
  if (!isGenericSummary(rawSummary)) {
    about = rawSummary;
  } else if (Object.hasOwn(marketProfiles, sym)) {
    about = marketProfiles[sym];
  } else if (Object.hasOwn(marketProfiles, key)) {
    about = marketProfiles[key];
  } else if (Object.hasOwn(marketProfiles, dotKey)) {
    about = marketProfiles[dotKey];
  } else {
    const idxTag = stock.inNifty50
      ? 'Nifty 50'
      : stock.inNifty100
      ? 'Nifty 100'
      : stock.inNifty500
      ? 'Nifty 500'
      : stock.inNasdaq100 && stock.inSp500
      ? 'Nasdaq 100 & S&P 500'
      : stock.inNasdaq100
      ? 'Nasdaq 100'
      : stock.inSp500
      ? 'S&P 500'
      : isUs
      ? 'US-listed'
      : 'NSE/BSE-listed';
    if (industry && sector && industry.toLowerCase() !== sector.toLowerCase()) {
      about = `${name} is a ${idxTag} company operating in ${industry} within the ${sector} sector.`;
    } else if (industry) {
      about = `${name} is a ${idxTag} company operating in ${industry}.`;
    } else if (sector) {
      about = `${name} is a ${idxTag} company operating in the ${sector} sector.`;
    } else {
      about = `${name} is a publicly traded ${idxTag} security on ${exch}.`;
    }
    if (rawSummary && !/pending fundamental research|imported from broker/i.test(rawSummary)) {
      extraSnapshot = rawSummary;
    }
  }

  const strength =
    typeof f.bull === 'string' &&
    f.bull.trim() &&
    !/pending fundamental research/i.test(f.bull)
      ? f.bull.trim()
      : '';

  const metricsParts = [];
  const peStr = cleanMetricStr(f.pe);
  const roeStr = cleanMetricStr(f.roe);
  const opmStr = cleanMetricStr(f.opm);
  const dyStr = cleanMetricStr(f.divYield);
  if (peStr) metricsParts.push(`P/E ${peStr}`);
  if (roeStr) metricsParts.push(`ROE ${roeStr}`);
  if (opmStr) metricsParts.push(`OPM ${opmStr}`);
  if (dyStr && dyStr !== '0.00%' && dyStr !== '0%' && dyStr !== '0.0%') {
    metricsParts.push(`Yield ${dyStr}`);
  }

  return {
    sym,
    name,
    exch,
    market: isUs ? 'US' : 'IN',
    sector,
    industry: industry && industry.toLowerCase() !== sector.toLowerCase() ? industry : '',
    mcap,
    about,
    extraSnapshot,
    strength,
    metricsLine: metricsParts.join(' · '),
  };
}
