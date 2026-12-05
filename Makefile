SHELL := /bin/bash

.PHONY: help install neo4j dev server web build start check clean

help:
	@echo "make install  安装 server 与 web 依赖"
	@echo "make neo4j    启动 Neo4j (docker，密码 graphrag123)"
	@echo "make dev      同时起后端(8000)与前端(5173)"
	@echo "make server   只起后端"
	@echo "make web      只起前端"
	@echo "make build    构建前端与后端，之后 make start 单进程跑全栈"
	@echo "make check    类型检查"

install:
	npm --prefix server install
	npm --prefix web install

neo4j:
	docker compose up -d neo4j

dev:
	node scripts/dev.js

server:
	npm --prefix server run dev

web:
	npm --prefix web run dev

build:
	npm --prefix web run build
	npm --prefix server run build

start:
	node server/dist/index.js

check:
	npm --prefix server run typecheck