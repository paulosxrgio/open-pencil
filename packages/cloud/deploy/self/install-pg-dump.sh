#!/usr/bin/env bash
# Installs pg_dump 17 on an Ubuntu runner from PostgreSQL's own repository: Neon runs PostgreSQL 17,
# whose dumps need a client at least as new.
set -euo pipefail
sudo apt-get install -y -qq postgresql-common >/dev/null
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y >/dev/null
sudo apt-get install -y -qq postgresql-client-17 >/dev/null
