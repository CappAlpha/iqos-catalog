const wholeRubles = new Intl.NumberFormat("ru-RU");

export const formatPriceMinor = (totalMinor: number) => {
  const rubles = wholeRubles.format(Math.trunc(totalMinor / 100));
  const kopecks = Math.abs(totalMinor % 100);
  const fraction = kopecks === 0 ? "" : `,${String(kopecks).padStart(2, "0")}`;
  return `${rubles}${fraction} ₽`;
};

export const formatPrice = (rubles: number) =>
  formatPriceMinor(Math.round(rubles * 100));
