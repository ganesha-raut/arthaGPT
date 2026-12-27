import os

from celery import Celery

from .tasks import recover, run

app = Celery("artha", broker=os.environ["REDIS_URL"])
app.conf.update(
    task_ignore_result=True,
    worker_prefetch_multiplier=1,
    task_acks_late=True,
    broker_connection_retry_on_startup=True,
    task_time_limit=420,
)


@app.task
def execute(job_id):
    run(job_id)


@app.task
def sweep():
    for job in recover():
        execute.delay(job)


app.conf.beat_schedule = {"resume": {"task": sweep.name, "schedule": 60.0}}
