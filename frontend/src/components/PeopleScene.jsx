// The People card's picture (views/Home.jsx): a second line rolling past French Quarter galleries. Drawn
// people, not anyone real. The parade steps in place while the street slides by, on CSS (index.css, "second
// line"), so it loops without a seam and stops under prefers-reduced-motion like the other scenes.

const BRASS = "#f2c14e";
const BRASS_DARK = "#c98f24";
const HIP = { transformOrigin: "0px -42px" };
const SHOULDER = { transformOrigin: "0px -72px" };

const limb = (d, stroke, width = 6) => <path d={d} stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" fill="none" />;

const Head = ({ skin }) => <circle cx="1" cy="-89" r="9" fill={skin} />;

// One walker, feet at (x, 0), facing right. `back` is drawn behind the body and `front` over it.
function Walker({ x, y = 302, size = 1, beat = 0, skin, top, legs, shoes = "#241c26", skirt, hair, back, front }) {
  const delay = { animationDelay: `${-beat}s` };
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      <ellipse cx="0" cy="1" rx="17" ry="3" fill="#1d1420" opacity="0.3" />
      <g className="scene-bob" style={delay}>
        {back}
        {["scene-leg", "scene-leg scene-leg--other"].map((leg) => (
          <g key={leg} className={leg} style={{ ...HIP, ...delay }}>
            {limb("M0 -42L1 -4", legs, 7.5)}
            {limb("M0 -2H7", shoes, 5)}
          </g>
        ))}
        {skirt && <path d="M-9 -56H9L16 -24Q0 -18 -16 -24Z" fill={skirt} />}
        <rect x="-10" y="-79" width="20" height="40" rx="8" fill={top} />
        <rect x="-3" y="-84" width="7" height="8" fill={skin} />
        <Head skin={skin} />
        {hair}
        {front}
      </g>
    </g>
  );
}

const shortHair = (fill) => <path d="M-8.4 -87a9.4 9.4 0 0 1 17.6 -5.4q-7 -1.8 -10 0.8q-1.4 5.4 -4.6 7.6q-2.4 -0.6 -3 -3z" fill={fill} />;
const curls = (fill) => (
  <g fill={fill}>
    <circle cx="-6" cy="-92" r="7" />
    <circle cx="0" cy="-97" r="7" />
    <circle cx="6" cy="-96" r="5" />
    <circle cx="-8" cy="-85" r="5.4" />
  </g>
);
const longHair = (fill) => <path d="M9 -92A9.6 9.6 0 0 0 -9 -90Q-12 -78 -10 -70Q-4 -70 -3 -78Q-3 -90 9 -92Z" fill={fill} />;

// A fringed second-line parasol, its handle at (0, 0).
function Parasol({ x, y, panels, beat = 0 }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className="scene-parasol" style={{ transformOrigin: "0px 0px", animationDelay: `${-beat}s` }}>
        <path d="M0 2V-50" stroke="#5b3a25" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M-32 -34Q0 -72 32 -34Z" fill={panels[0]} />
        <path d="M-13 -34Q-9 -53 0 -53Q9 -53 13 -34Z" fill={panels[1]} />
        <path d="M-32 -34Q-22 -46 -22 -46Q-15 -40 -13 -34ZM32 -34Q22 -46 22 -46Q15 -40 13 -34Z" fill={panels[2]} />
        <path d="M-32 -33H32" stroke="#fff6df" strokeWidth="5" strokeDasharray="2 2.2" />
        <circle cx="0" cy="-55" r="3" fill={BRASS} />
      </g>
    </g>
  );
}

// A raised arm waving a white handkerchief.
const Hankie = ({ skin, beat = 0 }) => (
  <g className="scene-wave" style={{ ...SHOULDER, animationDelay: `${-beat}s` }}>
    {limb("M0 -72L14 -104", skin, 5)}
    <path d="M13 -104Q22 -116 31 -108Q27 -104 30 -97Q21 -100 13 -104Z" fill="#fffaf0" />
  </g>
);

const BandCap = () => (
  <g>
    <path d="M-9 -93Q-9 -102 1 -102Q11 -102 11 -93Z" fill="#fffaf0" />
    <path d="M-9 -94H11V-91H-9Z" fill="#241c26" />
    <path d="M10 -92L17 -90" stroke="#241c26" strokeWidth="2.4" strokeLinecap="round" />
  </g>
);

const shirt = "#fffaf0";
const slacks = "#2b2436";

function Parade() {
  return (
    <g>
      {/* A neighbor rolling along at the back, hankie up. */}
      <g transform="translate(44 302)">
        <ellipse cx="2" cy="1" rx="24" ry="3" fill="#1d1420" opacity="0.3" />
        <g className="scene-bob scene-bob--soft">
          {limb("M-10 -34H9L15 -12H22", "#3f5f8a", 7.5)}
          <rect x="-15" y="-68" width="20" height="36" rx="8" fill="#e4673f" />
          <g transform="translate(-5 12)">
            <rect x="-3" y="-84" width="7" height="8" fill="#f1c9a5" />
            <Head skin="#f1c9a5" />
            {shortHair("#a9a3a0")}
            <Hankie skin="#f1c9a5" beat={0.3} />
          </g>
        </g>
        <path d="M-18 -56V-24M-22 -56H-16M-18 -28H12L18 -8H25" stroke="#c9ced6" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        <g className="scene-wheel" style={{ transformOrigin: "-6px -18px" }}>
          <circle cx="-6" cy="-18" r="17" fill="none" stroke="#241c26" strokeWidth="3.4" />
          <path d="M-22 -18H10M-6 -34V-2M-17.3 -29.300L5.3 -6.700M-17.3 -6.700L5.3 -29.3" stroke="#c9ced6" strokeWidth="1.1" />
        </g>
        <circle cx="20" cy="-4" r="4" fill="#241c26" />
      </g>

      {/* A grandmother in her church hat. */}
      <Walker
        x={106}
        beat={0.2}
        size={0.94}
        skin="#6f4430"
        top="#8d5bb5"
        skirt="#8d5bb5"
        legs="#6f4430"
        hair={
          <g>
            <path d="M-8 -86Q-10 -96 0 -97Q8 -97 9 -91Q0 -91 -2 -84Q-6 -82 -8 -86Z" fill="#d9d4d0" />
            <path d="M-16 -94Q1 -90 18 -95Q10 -98 8 -98Q7 -108 0 -108Q-7 -108 -7 -98Q-12 -97 -16 -94Z" fill="#f2c14e" />
            <circle cx="-6" cy="-99" r="4" fill="#fffaf0" />
          </g>
        }
        back={limb("M0 -72L-9 -52", "#7a4c9f", 6)}
        front={<Hankie skin="#6f4430" beat={0.5} />}
      />

      {/* A father with his little girl up on his shoulders. */}
      <Walker
        x={166}
        beat={0.45}
        skin="#c68642"
        top="#2f8f83"
        legs="#46546e"
        hair={shortHair("#241a16")}
        front={
          <g>
            <g transform="translate(-2 -94)">
              {limb("M2 -2Q10 0 9 14", "#f08b74", 5.5)}
              <rect x="-7" y="-24" width="14" height="25" rx="6" fill="#f08b74" />
              <circle cx="1" cy="-31" r="7.4" fill="#d99a5b" />
              <path d="M-6.5 -30a7.6 7.6 0 0 1 14.2 -4q-7 -1 -9.2 2q-2 3 -5 2z" fill="#2b1d14" />
              <circle cx="-7" cy="-36" r="3.8" fill="#2b1d14" />
              <g className="scene-wave" style={{ transformOrigin: "0px -20px" }}>
                {limb("M0 -20L12 -36", "#d99a5b", 4)}
              </g>
            </g>
            {limb("M1 -72L11 -76L8 -82", "#c68642", 5)}
          </g>
        }
      />

      {/* The band: bass drum, sousaphone, trombone, trumpet. */}
      <Walker
        x={230}
        skin="#8d5a3b"
        top={shirt}
        legs={slacks}
        hair={<BandCap />}
        front={
          <g>
            <ellipse cx="22" cy="-58" rx="17" ry="20" fill="#fff6df" stroke="#b5392c" strokeWidth="4.5" />
            <path d="M22 -70L25 -61H34L27 -56L29.5 -47L22 -52L14.5 -47L17 -56L10 -61H19Z" fill={BRASS} />
            <g className="scene-beat" style={SHOULDER}>
              {limb("M0 -72L13 -84L20 -76", shirt, 6)}
              <path d="M20 -76L25 -64" stroke="#5b3a25" strokeWidth="2.4" strokeLinecap="round" />
              <circle cx="25.5" cy="-62" r="4" fill="#fffaf0" stroke="#d9c8b0" />
            </g>
          </g>
        }
      />
      <Walker
        x={303}
        beat={0.15}
        size={1.04}
        skin="#5c3826"
        top={shirt}
        legs={slacks}
        hair={<BandCap />}
        back={<path d="M-10 -52Q-26 -78 -10 -104Q-4 -114 6 -114" stroke={BRASS_DARK} strokeWidth="8" strokeLinecap="round" fill="none" />}
        front={
          <g>
            <path d="M-12 -50Q6 -34 16 -54Q20 -70 10 -83" stroke={BRASS} strokeWidth="7" strokeLinecap="round" fill="none" />
            <g className="scene-horn" style={{ transformOrigin: "4px -112px" }}>
              <ellipse cx="14" cy="-122" rx="19" ry="21" fill={BRASS} stroke={BRASS_DARK} strokeWidth="2" />
              <ellipse cx="17" cy="-122" rx="11" ry="13.5" fill="#8a5d14" />
            </g>
            {limb("M0 -72L10 -58L17 -62", shirt, 6)}
          </g>
        }
      />
      <Walker
        x={368}
        beat={0.5}
        skin="#e0ac7e"
        top={shirt}
        legs={slacks}
        hair={<BandCap />}
        front={
          <g>
            <g className="scene-horn" style={{ transformOrigin: "8px -86px" }}>
              <path d="M8 -84H34" stroke={BRASS} strokeWidth="3" />
              <path d="M-13 -76H18M-13 -76Q-19 -80 -13 -84H8" stroke={BRASS_DARK} strokeWidth="3" fill="none" />
              <path d="M17 -76L32 -86V-66Z" fill={BRASS} />
              <g className="scene-slide">
                <path d="M24 -84H46Q50 -81 46 -78H24" stroke={BRASS} strokeWidth="2.6" fill="none" />
                {limb("M0 -72L16 -68L30 -78", shirt, 5.5)}
                <circle cx="31" cy="-79" r="3.4" fill="#e0ac7e" />
              </g>
            </g>
          </g>
        }
      />
      <Walker
        x={448}
        beat={0.3}
        size={0.97}
        skin="#a86d45"
        top={shirt}
        legs={slacks}
        hair={
          <g>
            <path d="M-8 -90Q-15 -84 -11 -70Q-6 -72 -6 -84Z" fill="#241a16" />
            <BandCap />
          </g>
        }
        front={
          <g className="scene-horn" style={{ transformOrigin: "6px -86px" }}>
            <path d="M9 -87L34 -95" stroke={BRASS} strokeWidth="3.6" strokeLinecap="round" />
            <path d="M31 -94L45 -108L49 -91Z" fill={BRASS} />
            <path d="M16 -89Q19 -80 28 -84L30 -93" stroke={BRASS_DARK} strokeWidth="2.4" fill="none" />
            {limb("M0 -72L15 -73L21 -88", shirt, 5.5)}
            <circle cx="21" cy="-89" r="3.4" fill="#a86d45" />
          </g>
        }
      />

      {/* Out front: a dancer and the grand marshal, parasols up. */}
      <Walker
        x={520}
        beat={0.1}
        size={0.98}
        skin="#f1c9a5"
        top="#d9493b"
        skirt="#d9493b"
        legs="#f1c9a5"
        shoes="#fffaf0"
        hair={longHair("#9a4a24")}
        back={limb("M0 -72L-13 -60L-20 -70", "#f1c9a5", 5)}
        front={
          <g>
            {limb("M0 -72L12 -82L15 -98", "#f1c9a5", 5)}
            <Parasol x={15} y={-98} panels={["#2f9f7f", "#fff6df", "#f2c14e"]} beat={0.4} />
          </g>
        }
      />
      <Walker
        x={584}
        beat={0.4}
        size={1.06}
        skin="#4f3022"
        top="#2b2436"
        legs="#2b2436"
        shoes="#fffaf0"
        hair={
          <g>
            <path d="M-7 -96H9V-106Q1 -110 -7 -106Z" fill="#17121d" />
            <path d="M-13 -95Q1 -91 15 -95" stroke="#17121d" strokeWidth="3.6" strokeLinecap="round" />
            <path d="M-7 -98H9" stroke={BRASS} strokeWidth="2.6" />
          </g>
        }
        back={limb("M0 -72L-14 -62L-17 -48", "#201a2a", 6.5)}
        front={
          <g>
            <path d="M-8 -77L9 -46L4 -42L-10 -68Z" fill={BRASS} />
            {limb("M0 -72L12 -80L13 -96", "#3a3148", 6)}
            <circle cx="13" cy="-97" r="3.8" fill="#fffaf0" />
            <Parasol x={13} y={-98} panels={["#7b4bb0", "#f2c14e", "#2f9f7f"]} />
          </g>
        }
      />
    </g>
  );
}

// Someone at the gallery rail, seen from the waist up, waving.
function Neighbor({ x, skin, top, hair, beat = 0, flip = 1 }) {
  return (
    <g transform={`translate(${x} 170) scale(${flip * 0.8} 0.8)`}>
      <rect x="-10" y="-68" width="20" height="40" rx="8" fill={top} />
      <g transform="translate(0 11)">
        <rect x="-3" y="-84" width="7" height="8" fill={skin} />
        <Head skin={skin} />
        {hair}
        <g className="scene-wave" style={{ ...SHOULDER, animationDelay: `${-beat}s` }}>
          {limb("M2 -72L15 -100", skin, 5)}
        </g>
      </g>
    </g>
  );
}

// A two-story Creole townhouse with an iron gallery over the sidewalk, 213 wide.
function Townhouse({ x, wall, shutter, children }) {
  const doors = [22, 88, 154];
  return (
    <g transform={`translate(${x} 0)`}>
      <rect x="0" y="34" width="212" height="230" fill={wall} />
      <rect x="0" y="28" width="212" height="9" fill="#f3e2cf" />
      <rect x="0" y="148" width="212" height="116" fill="#1d1428" opacity="0.18" />
      {doors.map((dx) =>
        [70, 184].map((dy) => (
          <g key={`${dx}-${dy}`}>
            <rect x={dx - 2} y={dy - 2} width="40" height={dy === 70 ? 80 : 82} fill="#f3e2cf" />
            <rect x={dx + 9} y={dy} width="18" height="80" fill="#ffd98a" />
            <path d={`M${dx + 18} ${dy}V${dy + 80}M${dx + 9} ${dy + 26}H${dx + 27}M${dx + 9} ${dy + 52}H${dx + 27}`} stroke="#c98f4a" strokeWidth="1.2" />
            <rect x={dx} y={dy} width="9" height="80" fill={shutter} />
            <rect x={dx + 27} y={dy} width="9" height="80" fill={shutter} />
          </g>
        )),
      )}
      {children}
      {/* The gallery: roof, posts, rail and deck. */}
      <path d="M-2 54H214L210 47H2Z" fill="#4a3a56" />
      <path d="M0 57q8.9 9 17.7 0t17.7 0t17.7 0t17.7 0t17.7 0t17.7 0t17.7 0t17.7 0t17.7 0t17.7 0t17.7 0t17.7 0" stroke="#2a2033" strokeWidth="1.6" fill="none" />
      <path d="M0 128H212M0 146H212" stroke="#2a2033" strokeWidth="2.2" />
      <path d="M0 137H212" stroke="#2a2033" strokeWidth="17" strokeDasharray="1.4 5.225" />
      <rect x="-2" y="148" width="216" height="6" fill="#4a3a56" />
      <path d="M2 54V264M71 54V264M141 54V264M210 54V264" stroke="#2a2033" strokeWidth="2.6" />
      {[36, 106, 176].map((fx) => (
        <g key={fx}>
          <path d={`M${fx} 154V162`} stroke="#2a2033" strokeWidth="1.2" />
          <path d={`M${fx - 11} 172Q${fx - 8} 160 ${fx} 161Q${fx + 8} 160 ${fx + 11} 172Q${fx + 5} 167 ${fx + 3} 175Q${fx} 168 ${fx - 3} 175Q${fx - 5} 167 ${fx - 11} 172Z`} fill="#3f7d56" />
        </g>
      ))}
    </g>
  );
}

function Block() {
  return (
    <g>
      <Townhouse x={0} wall="#c9675a" shutter="#2f5d57">
        <Neighbor x={56} skin="#8d5a3b" top="#f2c14e" hair={curls("#241a16")} />
        <Neighbor x={122} skin="#f1c9a5" top="#4f8fc0" hair={shortHair("#c98b3a")} beat={0.4} flip={-1} />
      </Townhouse>
      <Townhouse x={213.4} wall="#d9a154" shutter="#54407f">
        <Neighbor x={106} skin="#c68642" top="#e9e2f2" hair={longHair("#241a16")} beat={0.2} />
      </Townhouse>
      <Townhouse x={426.8} wall="#6d9c96" shutter="#8a3b34">
        <Neighbor x={40} skin="#e0ac7e" top="#d9493b" hair={longHair("#4a2c1a")} beat={0.5} flip={-1} />
        <Neighbor x={106} skin="#5c3826" top="#fffaf0" hair={shortHair("#d9d4d0")} beat={0.1} />
      </Townhouse>
    </g>
  );
}

const NOTES = [
  [334, 168, "0s"],
  [412, 178, "-1.300s"],
  [492, 176, "-2.600s"],
];

export default function PeopleScene() {
  return (
    <svg className="scene scene--people" viewBox="0 0 640 320" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="pp-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a3a86" />
          <stop offset="1" stopColor="#f0a070" />
        </linearGradient>
        <linearGradient id="pp-dusk" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3a2a66" stopOpacity="0.5" />
          <stop offset="1" stopColor="#3a2a66" stopOpacity="0.22" />
        </linearGradient>
      </defs>
      <rect width="640" height="320" fill="url(#pp-sky)" />
      <g className="scene-street">
        <Block />
        <g transform="translate(640 0)">
          <Block />
        </g>
      </g>
      <rect width="640" height="264" fill="url(#pp-dusk)" />
      <rect y="262" width="640" height="10" fill="#b9a7a0" />
      <rect y="272" width="640" height="48" fill="#5d4d60" />
      <g className="scene-street">
        <path d="M0 267H1280" stroke="#8f7d7c" strokeWidth="9" strokeDasharray="1.5 78.5" />
        <path d="M0 312H1280" stroke="#75637a" strokeWidth="2.4" strokeDasharray="44 36" />
      </g>
      <Parade />
      {NOTES.map(([x, y, delay]) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <g className="scene-note" style={{ animationDelay: delay }}>
            <path d="M0 0V-15L10 -18V-3" stroke="#fff6df" strokeWidth="2.2" fill="none" />
            <ellipse cx="-3" cy="0" rx="3.8" ry="2.8" fill="#fff6df" />
            <ellipse cx="7" cy="-3" rx="3.8" ry="2.8" fill="#fff6df" />
          </g>
        </g>
      ))}
    </svg>
  );
}
