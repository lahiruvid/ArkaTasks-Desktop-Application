/** The same pictures as on the desktop dashboard. */

function Bed({ width, pillows }: { width: number; pillows: number[] }) {
  return (
    <svg
      viewBox={`0 0 ${width} 20`}
      width={width * 1.2}
      height={24}
      fill="none"
      className="bed"
      aria-hidden
    >
      <rect
        x="1.8"
        y="10.5"
        width={width - 3.6}
        height="5.7"
        fill="currentColor"
        opacity="0.22"
      />
      <path
        d={`M1.8 18.6V4.4a2 2 0 0 1 2-2h${width - 7.6}a2 2 0 0 1 2 2v14.2M1.8 16.2h${width - 3.6}M1.8 10.5h${width - 3.6}`}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {pillows.map((x) => (
        <rect
          key={x}
          x={x}
          y="5.4"
          width="7"
          height="3.9"
          rx="1.3"
          fill="currentColor"
        />
      ))}
    </svg>
  );
}

export const SingleBed = () => <Bed width={14} pillows={[3.5]} />;
export const DoubleBed = () => <Bed width={24} pillows={[4, 13]} />;

export const OutIcon = () => (
  <svg viewBox="0 0 24 24" className="line-icon" aria-hidden>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
  </svg>
);

export const BackIcon = () => (
  <svg viewBox="0 0 24 24" className="line-icon" aria-hidden>
    <path d="M15 5l-7 7 7 7" />
  </svg>
);

export const DoneIcon = () => (
  <svg viewBox="0 0 24 24" className="done" role="img" aria-label="Cleaned">
    <path d="M7 12.5l3.5 3.5L17 9" />
  </svg>
);

export const ShareIcon = () => (
  <svg viewBox="0 0 24 24" className="line-icon" aria-hidden>
    <path d="M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1" />
  </svg>
);

export const GoogleIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden>
    <path
      fill="#4285F4"
      d="M23 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.2a5.3 5.3 0 0 1-2.3 3.5v2.9h3.7c2.2-2 3.4-5 3.4-8.6z"
    />
    <path
      fill="#34A853"
      d="M12 23.5c3.1 0 5.7-1 7.6-2.8l-3.7-2.9c-1 .7-2.3 1.1-3.9 1.1-3 0-5.5-2-6.4-4.7H1.8v3A11.5 11.5 0 0 0 12 23.5z"
    />
    <path
      fill="#FBBC05"
      d="M5.6 14.2a6.9 6.9 0 0 1 0-4.4v-3H1.8a11.5 11.5 0 0 0 0 10.4z"
    />
    <path
      fill="#EA4335"
      d="M12 5.1c1.7 0 3.2.6 4.4 1.7l3.3-3.3A11.5 11.5 0 0 0 1.8 6.8l3.8 3C6.5 7.1 9 5.1 12 5.1z"
    />
  </svg>
);

export const Sun = ({ size }: { size: number }) => (
  <img src="/favicon.svg" alt="" width={size} height={size} className="sun" />
);
