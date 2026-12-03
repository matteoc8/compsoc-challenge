# C# IntelliSense for the compiler page (Roslyn). About 150-300 MB of RAM in use.
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY CSharpLs.csproj .
RUN dotnet restore
COPY . .
RUN dotnet publish -c Release -o /app --no-restore
# .NET's reference assemblies with their XML docs: completions and hovers show the real docs
RUN mkdir /refs && cp "$(ls -d /usr/share/dotnet/packs/Microsoft.NETCore.App.Ref/8.*/ref/net8.0 | sort -V | tail -1)"/* /refs/

FROM mcr.microsoft.com/dotnet/aspnet:8.0
WORKDIR /app
COPY --from=build /app .
COPY --from=build /refs /refs
# Workstation GC and a heap cap keep it small on the 2 GB droplet
ENV ASPNETCORE_URLS=http://0.0.0.0:5050 \
    REF_DIR=/refs \
    DOTNET_gcServer=0 \
    DOTNET_GCHeapHardLimit=0x14000000 \
    DOTNET_TieredPGO=1
USER $APP_UID
EXPOSE 5050
ENTRYPOINT ["dotnet", "CSharpLs.dll"]
