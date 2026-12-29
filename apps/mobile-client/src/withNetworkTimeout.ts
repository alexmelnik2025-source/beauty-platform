// A mobile connection can stall without rejecting fetch. Let the screen offer a retry
// and ignore a late response to the expired read.
const TIMEOUT_MS = 30_000;

export function withNetworkTimeout<T>(request: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const deadline = performance.now() + TIMEOUT_MS;
    const expire = () => reject(new TypeError('Network request timed out'));
    const timer = setTimeout(expire, TIMEOUT_MS);

    // Promise callbacks can run before an overdue timer when the JS thread resumes.
    function finish<R>(settle: (result: R) => void, result: R) {
      clearTimeout(timer);
      if (performance.now() >= deadline) expire();
      else settle(result);
    }

    request.then(
      (value) => finish(resolve, value),
      (error: unknown) => finish(reject, error),
    );
  });
}
