/** Beds seen from the front: a narrow one with one pillow, a wide one with two. */
function Bed({ width, pillows }: { width: number; pillows: number[] }) {
  return (
    <svg
      viewBox={`0 0 ${width} 20`}
      width={width}
      height={20}
      fill="none"
      className="shrink-0 text-teal-800"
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

export const SingleBedIcon = () => <Bed width={14} pillows={[3.5]} />;
export const DoubleBedIcon = () => <Bed width={24} pillows={[4, 13]} />;
