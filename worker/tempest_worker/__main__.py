import argparse

from tempest_worker import __version__

parser = argparse.ArgumentParser(prog="tempest_worker")
parser.add_argument("--version", action="version", version=__version__)
parser.parse_args()
