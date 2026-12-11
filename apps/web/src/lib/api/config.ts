export const IS_API_MODE = process.env.NEXT_PUBLIC_DATA_SOURCE === "api";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api";
