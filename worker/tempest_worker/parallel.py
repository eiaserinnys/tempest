"""Bounded concurrent execution of ffmpeg steps belonging to one job."""
from concurrent.futures import ThreadPoolExecutor, as_completed


def run_parallel(ctx, tasks, progress):
    low, high = progress
    with ThreadPoolExecutor(max_workers=ctx.config.render_parallel) as pool:
        futures = [pool.submit(task) for task in tasks]
        try:
            for done, future in enumerate(as_completed(futures), 1):
                future.result()
                ctx.progress = low + (high - low) * done / len(futures)
        except BaseException:
            ctx.aborted.set()
            for future in futures:
                future.cancel()
            raise
