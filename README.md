# SkillFlex

A campus peer-help web app for BUBT, built with Flask, SQLite and plain HTML/CSS/JavaScript.

## Features

- Post tasks and submit proposals
- Private chat between members
- Simulated escrow wallet with CSV export (no real money)
- Practice quizzes with optional Gemini questions and a local fallback

## Getting started

```sh
git clone https://github.com/FarhanaAsha/Skillflex.git
cd Skillflex
pip install flask
python campus_server.py
```

Open http://127.0.0.1:5000. The database is created automatically.

## Run tests

```sh
python -m unittest -v test_campus_server.py
```

## Limitations

This is a student project. Login only checks an ID and does not verify ownership, so do not use it with real sensitive data.
