// A single curved leaf, repeated along the two stems.
export function Botanical() {
  return (
    <svg
      aria-hidden="true"
      className="botanical"
      viewBox="0 0 200 330"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.1"
    >
      <defs>
        <g id="blade">
          <path fill="currentColor" fillOpacity=".08" d="M0 0C-17-19-19-44 5-82 6-55 23-34 0 0Z" />
          <path
            strokeWidth=".8"
            d="M0 0Q-4-44 5-82 M-1-13Q-9-27-11-39M-1-21Q6-31 9-47M0-37Q-5-47-5-56M1-48Q5-53 6-62"
          />
        </g>
      </defs>
      <path d="M-9 344 Q78 199 48 65M12 305Q82 199 132 183M-10 276Q36 213 26 167" />
      {[
        'translate(48 65) rotate(-14) scale(.94)',
        'translate(55 126) rotate(28) scale(1.22)',
        'translate(55 157) rotate(-36) scale(1.25)',
        'translate(48 197) rotate(46) scale(.98)',
        'translate(27 253) rotate(-15) scale(1.2)',
        'translate(58 243) rotate(14) scale(.76)',
        'translate(88 211) rotate(89) scale(.94)',
        'translate(110 195) rotate(55) scale(1.18)',
        'translate(24 288) rotate(72) scale(1.1)',
        'translate(9 316) rotate(100) scale(1.17)',
      ].map((t) => (
        <use key={t} href="#blade" transform={t} />
      ))}
    </svg>
  )
}
