// Error que la pantalla puede mostrar tal cual: el mensaje ya viene en lenguaje simple.
export class ApiError extends Error {}

export async function call(name, args) {
  const response = await window.api.call(name, args);
  if (!response.ok) throw new ApiError(response.message);
  return response.value;
}
