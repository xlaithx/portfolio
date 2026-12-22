// Content for the 3D portfolio. Plain data, no DOM code.
// Paths (film, poster, images) are relative to 3d/index.html, so they start with ../
const ROOT = '../';
// Facts come from the live site (bylaith.com, Dec 2026) and Laith's CV.
// Rule: never name the AI tool. Say "AI coding agents" or "agentic coding".

export const profile = {
  name: 'Laith Ellabadi', // site spelling; CV and official documents use "Laith Allabadi"
  first: 'Laith',
  last: 'Ellabadi',
  role: 'Lead Automation Developer & Technical PM',
  headline: 'I build software by directing AI agents, and robots with my team.',
  intro:
    'Ten projects, from 360° home tours in Amman to self-driving race cars. ' +
    'Pick one up to see its film and what I built.',
  practice: ['Agentic coding', 'AI', 'Automation', 'Robotics'],
  location: 'Amman, Jordan',
  timezone: 'Asia/Amman',
  education: {
    degree: 'B.Sc. Computer Engineering',
    school: 'Jordan University of Science and Technology (JUST)',
    dates: 'Expected Jan 2027',
  },
  contact: {
    email: 'laithellabadi04@gmail.com',
    linkedin: 'https://www.linkedin.com/in/laith-allabadi',
    github: 'https://github.com/xlaithx',
    site: 'https://bylaith.com',
  },
  // Counted from the repositories on 2026-11-08 (live site, "By the numbers").
  stats: {
    asOf: '2026-11-08',
    items: [
      { value: 344, label: 'commits across 8 repositories' },
      { value: 179, label: 'co-authored with AI coding agents' },
      { value: 254, label: 'ROS 2 tests passing on the JAGP car' },
      { value: 48, label: 'decision records for JAGP' },
    ],
  },
  // "How I work with agents" (live site, method section).
  method: [
    { title: 'Read the brain first.', body: 'Every project keeps notes the agent reads before it touches code.' },
    { title: "A change isn't done until its docs are.", body: 'Status, decision record and dev log ship in the same pull request.' },
    { title: 'An LLM never produces a number shown as a result.', body: 'Figures come from a deterministic engine you can test.' },
    { title: 'Agents read and prepare. A person decides.', body: 'Suggestions are drafted, compared and approved by a human.' },
    { title: 'Leave a resume point.', body: 'The next session only has to hear: resume.' },
    { title: 'Never print a token.', body: 'Secrets stay in the environment, never in a commit or a log.' },
  ],
  credits: [
    { label: 'Robotics with', name: 'Mohannad Rababah', note: 'Sumo, line follower, JAGP and OpenAMR' },
    { label: 'Chapter photos', name: 'IEEE RAS JUST', note: 'Photos courtesy of the chapter' },
    { label: 'Films', name: 'Rendered from code', note: 'Real screen recordings, liquid glass' },
  ],
  footer: '© 2026 Laith Ellabadi. Robots built with Mohannad Rababah. Chapter photos courtesy of IEEE RAS JUST.',
};

const film = (id) => `${ROOT}films/${id}.mp4`;
const poster = (id) => `${ROOT}films/${id}.jpg`;
const media = (f) => `${ROOT}media/${f}`;

// Order = suggested order in the scene. group: 'software' | 'robotics'.
// status: short label for a chip. points: three lines for the detail panel.
export const projects = [
  {
    id: 'merlin',
    group: 'software',
    title: 'Merlin',
    kicker: 'Clinical supply AI, governed.',
    summary:
      'An AI system for clinical-trial drug supply. It reads trial protocols and pulls out the inputs with citations a person checks. The forecast comes from a deterministic engine, never from the model.',
    role: 'Freelance AI developer for Merlin Supply Chain Consulting',
    status: 'Stage 1 shipped',
    year: '2026',
    points: [
      'Upload a protocol, get a supply forecast, stockout dates and resupply flags.',
      'A copilot with a closed tool list and cited answers. It still works with no model.',
      'Every AI suggestion is accepted or dismissed by a person.',
    ],
    stack: ['FastAPI', 'Next.js 16', 'PostgreSQL', 'Monte Carlo'],
    links: [], // private demo, no public link
    film: film('merlin'),
    poster: poster('merlin'),
    images: [],
  },
  {
    id: 'jagp',
    group: 'robotics',
    title: 'JAGP',
    kicker: 'Jordan Autonomous Grand Prix.',
    summary:
      'A national race for 1:10-scale cars, run by the IEEE RAS JUST Chapter. Teams either drive their own car by remote or upload software that drives ours.',
    role: 'Vice-Chair',
    status: 'Race days 4–5 Apr 2027',
    year: '2026–27',
    points: [
      'Up to 64 teams per tier, in two tiers: COCKPIT (human driver) and AUTONOMA (fully autonomous).',
      'Planning runs as a bilingual knowledge base with 48 decision records.',
      "The organisers' car: a ROS 2 stack with 254 tests passing, built with AI coding agents in parallel.",
    ],
    stack: ['ROS 2', 'KiCad', 'YOLO11', 'Python'],
    links: [{ label: 'jagp.live', url: 'https://jagp.live' }],
    film: film('jagp'),
    poster: poster('jagp'),
    images: [{ src: media('jagp-track.webp'), alt: 'Top-down plan of one of the JAGP race track layouts' }],
    credit: 'With Chair Mohannad Rababah and the IEEE RAS JUST team.',
  },
  {
    id: 'darview',
    group: 'software',
    title: 'DarView',
    kicker: 'Step inside Amman.',
    summary:
      'Walk through homes, rentals and farm houses in Amman in 360° before you visit. I founded it and built it end to end: API, website, launch film and ad campaign.',
    role: 'Founder, built end to end',
    status: 'Live',
    year: '2026',
    points: [
      'A .NET 8 API and a React website for 360° tours.',
      'A bilingual English and Arabic campaign of 51 graphics and 3 reels, rendered from code.',
      'An experiment that turns linked 360° photos into a 3D model you can furnish.',
    ],
    stack: ['.NET 8', 'React', 'Vite', 'Remotion'],
    links: [{ label: 'thedarview.com', url: 'https://thedarview.com' }],
    film: film('darview'),
    poster: poster('darview'),
    images: [
      { src: media('darview-pano.webp'), alt: 'A living room seen in a DarView 360° tour' },
      { src: media('darview-site.webp'), alt: 'The DarView website home page' },
    ],
  },
  {
    id: 'trailer',
    group: 'software',
    title: 'Trailer Check',
    kicker: 'The spreadsheet, replaced.',
    summary:
      'A dispatch app that replaced the shared spreadsheet at a trucking company. Every trailer pickup goes through a checklist and a quality check.',
    role: 'Built and owned it, at UGL Dispatch Services',
    status: 'In daily use',
    year: '2026',
    points: [
      'Used daily by 10 to 15 staff, with more than 10,000 tickets processed.',
      'A strict pickup flow and QC sign-off with photo proof, enforced on the server.',
      'Live truck data from Samsara GPS, truck routing and hazmat alerts.',
    ],
    stack: ['FastAPI', 'SQLAlchemy 2', 'Next.js 15', 'SSE'],
    links: [], // internal tool
    film: film('trailer'),
    poster: poster('trailer'),
    images: [],
  },
  {
    id: 'covered',
    group: 'software',
    title: 'Covered Cams',
    kicker: 'An agent that looks.',
    summary:
      'An AI agent that checks truck cab cameras to see which ones drivers have covered, then updates the safety team’s sheet by itself.',
    role: 'Built it, at UGL Dispatch Services',
    status: 'Runs 3× a day',
    year: '2026',
    points: [
      'A vision model judges fresh inside-cab photos three times a day.',
      'The audit takes under 30 minutes for the whole fleet, down from about 4 hours per carrier by hand.',
      'Packaged as a skill anyone on the team can run, and it changes only the cells that changed.',
    ],
    stack: ['Python', 'Vision model', 'Google Sheets', 'Samsara API'],
    links: [],
    film: film('covered'),
    poster: poster('covered'),
    images: [],
  },
  {
    id: 'ugl',
    group: 'software',
    title: 'UGL Bots',
    kicker: 'Fleet safety, in real time.',
    summary:
      'Bots that warn a trucking safety team the moment a driver speeds or brakes hard. Alerts land in Telegram with a link to the truck.',
    role: 'Built them, at UGL Dispatch Services',
    status: 'Production',
    year: '2025–26',
    points: [
      'About 1,600 trucks across 30 motor carriers, checked about once a second.',
      'One Telegram channel alone has sent over a million alerts since Aug 2026.',
      'Async Python with cooldowns per truck, so every alert is worth reading.',
    ],
    stack: ['Python', 'aiohttp', 'Telegram', 'Samsara API'],
    links: [],
    film: film('ugl'),
    poster: poster('ugl'),
    images: [],
  },
  {
    id: 'grab',
    group: 'software',
    title: 'Grab&Go',
    kicker: 'Walk in. Take it. Walk out.',
    summary:
      'A shop with no checkout. Shoppers scan in with a QR code, cameras track what they pick up, and the wallet pays when they leave.',
    role: 'Front end, UI/UX and system logic (graduation project)',
    status: 'Graduation project',
    year: '2026',
    points: [
      'Designed the whole shopper flow, from the entry QR to the exit gate.',
      'The cart updates live from camera events, with no polling from the app.',
      'One-time signed QR entry tokens.',
    ],
    stack: ['Flutter', 'UI/UX', 'MQTT', 'SignalR'],
    links: [],
    film: film('grab'),
    poster: poster('grab'),
    images: [],
    credit: 'Backend by teammate Ahmad Edais.',
  },
  {
    id: 'sumo',
    group: 'robotics',
    title: 'Sumo Robot',
    kicker: 'Fully autonomous. No remote.',
    summary:
      'A robot that finds its opponent and pushes it out of the ring with nobody at the controls. Built for the HTU Sumo Robot Contest in 2024.',
    role: 'Co-builder',
    status: 'HTU contest 2024',
    year: '2024',
    points: [
      'ESP32 firmware in C++ that finds the opponent from its sensors.',
      'Practised about a million steps in a Unity simulation (ML-Agents, PPO) before the real ring.',
      'Built by a two-person team against a contest deadline.',
    ],
    stack: ['ESP32', 'C++', 'Unity', 'ML-Agents'],
    links: [],
    film: film('sumo'),
    poster: poster('sumo'),
    images: [
      { src: media('sumo-real-front.webp'), alt: 'The sumo robot from the front' },
      { src: media('sumo-real-side.webp'), alt: 'The sumo robot from the side' },
      { src: media('sumo-real-internals.webp'), alt: 'Inside the sumo robot: motors, wheels and the control board' },
    ],
    credit: 'Built with Mohannad Rababah.',
  },
  {
    id: 'line',
    group: 'robotics',
    title: 'Line Follower',
    kicker: 'Where it started.',
    summary:
      'A small robot that follows a black line around a track as fast as it can. Built for the JUST Robotics Competition in 2023.',
    role: 'Co-builder',
    status: 'JUST Robotics 2023',
    year: '2023',
    points: [
      'PID control with real-time sensor feedback, tuned on the track.',
      'Our first competition robot together. Not the last.',
    ],
    stack: ['Arduino', 'C++', 'PID'],
    links: [],
    film: film('line'),
    poster: poster('line'),
    images: [], // no photo or footage of this robot yet
    credit: 'Built with Mohannad Rababah.',
  },
  {
    id: 'openamr',
    group: 'robotics',
    title: 'OpenAMR Swarm',
    kicker: 'A warehouse that runs itself.',
    summary:
      'A warehouse where a fleet of small robots receives, stores and charges on its own. Mohannad’s project, already running in NVIDIA Isaac Sim. I’m joining the build next.',
    role: 'Joining the build',
    status: 'Up next',
    upcoming: true,
    year: '2027',
    points: [
      'The whole floor runs in Isaac Sim with ROS 2 Jazzy and Nav2.',
      'Robots coordinate without a central brain.',
      'Docking, arm cells and the OpenAMR v2 robot, led by Mohannad.',
    ],
    stack: ['Isaac Sim', 'ROS 2', 'Nav2', 'UR10e'],
    links: [],
    film: film('openamr'),
    poster: poster('openamr'),
    images: [
      { src: media('amr-v2-iso.webp'), alt: 'Render of the OpenAMR v2 robot' },
      { src: media('amr-isaac-overview.webp'), alt: 'The simulated warehouse floor in Isaac Sim' },
      { src: media('amr-isaac-arm.webp'), alt: 'A robot arm cell next to boxes in the simulation' },
      { src: media('amr-v2-driving.webp'), alt: 'The OpenAMR v2 robot driving, rendered' },
    ],
    credit: "Mohannad Rababah's project.",
  },
];

for (const p of projects) p.tagline = p.kicker; // alias

export const projectById = Object.fromEntries(projects.map((p) => [p.id, p]));

// Newest first.
export const experience = [
  {
    org: 'UGL Dispatch Services',
    title: 'Lead Automation Developer & Technical PM',
    dates: 'Mar 2026 – present',
    place: 'Amman',
    summary: 'Bots, an AI audit agent and a dispatch platform for a trucking fleet.',
    projects: ['trailer', 'covered', 'ugl'],
  },
  {
    org: 'UGL Dispatch Services',
    title: 'Automation Developer',
    dates: 'Nov 2025 – Mar 2026',
    place: 'Amman',
    summary: 'Started with real-time fleet safety bots on the Samsara API.',
    projects: ['ugl'],
  },
  {
    org: 'Merlin Supply Chain Consulting',
    title: 'Freelance AI Developer',
    dates: 'Sep 2026 – present',
    place: 'Remote',
    summary: 'Building Merlin AI OS, a clinical-trial supply platform.',
    projects: ['merlin'],
  },
  {
    org: 'Merlin Supply Chain Consulting',
    title: 'Executive Assistant & Digital Operations Lead',
    dates: 'Oct 2022 – Oct 2025',
    place: 'Amman',
    summary: 'Built the company website and set up its domain and business email.',
    projects: [],
  },
];

export const activities = {
  title: 'IEEE RAS JUST',
  summary:
    'I was Vice-Chair of the IEEE Robotics and Automation Society student chapter at JUST until Oct 2026. I taught the Arduino course and helped organise the chapter’s workshops and events.',
  roles: [
    { what: 'Vice-Chair, IEEE RAS JUST', how: 'Jan – Oct 2026' },
    { what: 'Secretary, IEEE RAS JUST', how: 'Oct 2025 – Jan 2026' },
    { what: 'Arduino course', how: 'Taught it' },
    { what: 'Jordan Autonomous Grand Prix', how: 'Vice-Chair' },
    { what: 'SolidWorks and ESP32 workshops', how: 'Helped organise' },
    { what: 'RAS Day', how: 'Helped organise' },
    { what: 'Charity iftar', how: 'Helped out' },
  ],
  photos: [
    { src: media('ras-arduino-teaching.webp'), alt: 'Arduino course session in a lab at JUST', caption: 'Arduino course, taught by Laith' },
    { src: media('ras-arduino-handson.webp'), alt: 'Students wiring Arduino boards', caption: 'Hands-on' },
    { src: media('ras-arduino-group.webp'), alt: 'Group photo from the Arduino course', caption: 'Arduino course' },
    { src: media('ras-iftar.webp'), alt: "The chapter's charity iftar", caption: 'Charity iftar' },
    { src: media('ras-esp32.webp'), alt: 'ESP32 workshop poster', caption: 'ESP32' },
    { src: media('ras-day.webp'), alt: 'RAS Day event', caption: 'RAS Day' },
    { src: media('ras-solidworks.webp'), alt: 'SolidWorks workshop', caption: 'SolidWorks' },
  ],
  credit: 'Chapter photos courtesy of IEEE RAS JUST.',
};

export default { profile, projects, projectById, experience, activities };
