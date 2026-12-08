import argparse

from tempest_worker import __version__

parser = argparse.ArgumentParser(prog='tempest_worker')
parser.add_argument('--version', action='version', version=__version__)
parser.add_argument('command', nargs='?', choices=['run', 'job'])
args = parser.parse_args()
if args.command == 'run':
    from tempest_worker.runner import main
    main()
elif args.command == 'job':
    from tempest_worker.runner import run_delegated_job
    run_delegated_job()
else:
    parser.print_help()
