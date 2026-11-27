# Receipt MVP

Offline sales and receipts web app for markets. Fill `receipt_app` in `../../config/app.config.json`, then from the business folder run `python3 _tools/build_receipt_app.py` and host the `dist/` folder over HTTPS. Sales reach the workspace in phone backups (`python3 _tools/read_backup.py FILE --write`).
