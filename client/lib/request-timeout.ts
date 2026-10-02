// Bound the whole read, including body parsing, even if transport ignores abort.
export async function withRequestTimeout<T>(
  read: (signal: AbortSignal) => Promise<T>,
  milliseconds = 15_000,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new Error("ARCHIDOC is taking too long to respond. Please try again."),
      );
      controller.abort();
    }, milliseconds);
  });
  try {
    return await Promise.race([read(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
