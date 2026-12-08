@echo off
chcp 65001 >nul
title Matrix Note - 手机局域网同步服务
echo ========================================================
echo   Matrix Note 手机端局域网服务启动中...
echo   请确保手机与电脑连接同一个 Wi-Fi，
echo   然后在手机浏览器打开下方显示的 Network (http://192.168.x.x:1420) 地址！
echo ========================================================
npm run dev
pause
