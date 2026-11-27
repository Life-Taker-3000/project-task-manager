import type { SVGProps } from 'react';

export default function ProductLogo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 781 781"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path
        d="M423.432 664.5H212L254.603 491.835C263.419 456.106 295.473 431 332.274 431H414.806C470.944 431 519.71 392.387 532.582 337.744L590 94L781 94L720.265 418.121C693.497 560.975 568.772 664.5 423.432 664.5Z"
        fill="#02CDB4"
      />
      <path
        d="M357.568 94L569 94L526.397 266.665C517.581 302.394 485.527 327.5 448.726 327.5L366.194 327.5C310.056 327.5 261.29 366.113 248.418 420.756L191 664.5L0 664.5L60.7347 340.379C87.503 197.525 212.228 94 357.568 94Z"
        fill="#086D65"
      />
    </svg>
  );
}
