@echo off
rem Double-cliquer : ouvre le formulaire, avec les droits d administrateur.
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -ArgumentList ('-NoProfile -NoExit -ExecutionPolicy Bypass -File \"%~dp0creer-serveur-linux.ps1\"')"
