FROM node:24-alpine AS frontend
WORKDIR /src/client
COPY client/package*.json ./
RUN npm install --no-audit --no-fund
COPY client/ ./
COPY shared/ /src/shared/
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS backend
WORKDIR /src
COPY server/DeskKit.csproj server/
RUN dotnet restore server/DeskKit.csproj
COPY server/ server/
COPY shared/ shared/
RUN dotnet publish server/DeskKit.csproj --no-restore -c Release -o /app

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends fonts-dejavu-core \
    && cp /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf /usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf /app/ \
    && rm -rf /var/lib/apt/lists/*
COPY --from=backend /app ./
COPY --from=frontend /src/client/dist ./wwwroot
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
USER $APP_UID
ENTRYPOINT ["dotnet", "DeskKit.dll"]
