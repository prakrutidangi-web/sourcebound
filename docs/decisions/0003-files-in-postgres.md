# 0003: Uploaded files are stored in PostgreSQL

Status: accepted, 2026-12-28

## Problem

The API receives an upload and the worker reads it later, possibly in another
container.

## Options

1. **Shared disk.** Simple on one machine. Many hosting platforms do not offer a disk
   shared between services, and a crash can leave a file with no record.
2. **Object storage such as S3.** The usual choice at scale. It adds a service to run
   and a cleanup job, because a file and its database row cannot be saved in one
   transaction.
3. **A `bytea` column in PostgreSQL.** The file, its record and its processing job are
   saved in one transaction.

## Choice

Option 3, with a 10 MB limit enforced by the database. Files have their own table, so
document lists never load them.

## Tradeoffs

- The database and its backups grow with every upload.
- The API holds a whole file in memory while saving it, which the size limit bounds.
- With many or larger files, object storage would be the better choice.
