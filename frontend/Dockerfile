FROM nginx:1.27-alpine

COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY frontend/index.html frontend/admin.html frontend/styles.css frontend/admin.css frontend/admin.js frontend/widget.js frontend/tech101-logo.svg frontend/tech101-mark.svg /usr/share/nginx/html/

EXPOSE 80
