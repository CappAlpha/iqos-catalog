import currency from "currency.js";

export const formatPrice = (price: number, quantity?: number) => {
  const totalPrice = price * (quantity ?? 1);
  const formattedPrice = currency(totalPrice, {
    symbol: "",
    separator: " ",
    precision: 0,
  }).format();

  return `${formattedPrice} ₽`;
};
