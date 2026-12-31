---
name: 'AI随手记 — 简约轻盈设计系统'
description: 'Unified minimalist, warm, and kawaii-friendly design system for AI随手记 across Assistant, Schedule, and Dashboard views.'
title: 'AI随手记 — 简约轻盈设计系统'
version: 2.0.0
generated: false
colors:
  primary: '#F5C431'
  on-primary: '#1E293B'
  primary-hover: '#EAB308'
  primary-container: '#FEF7DC'
  on-primary-container: '#713F12'
  secondary: '#6366F1'
  on-secondary: '#070707'
  secondary-container: '#EEF2FF'
  on-secondary-container: '#3730A3'
  accent: '#FB923C'
  neutral: '#1E293B'
  surface: '#FFFFFF'
  on-surface: '#1E293B'
  on-surface-variant: '#5B677B'
  surface-dim: '#F8F9FB'
  surface-container: '#F1F4F9'
  background: '#F8F9FB'
  text-primary: '#1E293B'
  text-secondary: '#5B677B'
  text-muted: '#94A3B8'
  border: '#E8ECF2'
  outline: '#E2E8F0'
  border-subtle: '#F1F4F9'
  error: '#D83D3D'
  error-container: '#FEF2F2'
  on-error-container: '#B91C1C'
  success: '#0C875E'
  success-container: '#ECFDF5'
  on-success-container: '#047857'
  warning: '#A56A07'
  warning-container: '#FFFBEB'
  on-warning-container: '#B45309'
typography:
  display-lg:
    fontFamily: 'Plus Jakarta Sans'
    fontSize: 40px
    fontWeight: 700
    lineHeight: 1.2
  display-lg-mobile:
    fontFamily: 'Plus Jakarta Sans'
    fontSize: 32px
    fontWeight: 700
    lineHeight: 1.25
  headline-lg:
    fontFamily: 'Plus Jakarta Sans'
    fontSize: 28px
    fontWeight: 700
    lineHeight: 1.25
  headline-md:
    fontFamily: 'Plus Jakarta Sans'
    fontSize: 24px
    fontWeight: 700
    lineHeight: 1.3
  headline-sm:
    fontFamily: 'Plus Jakarta Sans'
    fontSize: 20px
    fontWeight: 700
    lineHeight: 1.35
  title-lg:
    fontFamily: 'Plus Jakarta Sans'
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.4
  body-md:
    fontFamily: 'Noto Sans SC'
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.55
  body-sm:
    fontFamily: 'Noto Sans SC'
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.5
  label-sm:
    fontFamily: 'Noto Sans SC'
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.4
rounded:
  sm: 6px
  DEFAULT: 10px
  md: 12px
  lg: 16px
  xl: 20px
  2xl: 24px
  full: 9999px
spacing:
  unit: 8px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
motion:
  fast:
    duration: 150ms
    timingFunction: ease-out
  standard:
    duration: 250ms
    timingFunction: ease-in-out
---

# Design System Specification — AI随手记

## Overview
A clean, airy, and approachable light-mode design system blending minimalist clarity with subtle, youthful kawaii warmth. Soft rounded surfaces (`rounded-xl`, `rounded-2xl`, `rounded-full`), warm butter-yellow (`#F5C431`) brand accents, and pastel-tinted semantic pills keep daily finance, tasks, and notes effortless and delightful.

## Colors
- **Primary**: `#F5C431` (Warm Butter Yellow) with `#1E293B` high-contrast ink (`on-primary`).
- **Secondary**: `#6366F1` (Soft Indigo-Lavender) for AI insights, habit frequency pills, and smart accents.
- **Background & Surface**: `#F8F9FB` soft canvas background with crisp `#FFFFFF` floating cards and `#E8ECF2` hairline borders.
- **Semantic Containers**: Soft pastel tints (`success-container: #ECFDF5`, `warning-container: #FFFBEB`, `error-container: #FEF2F2`, `primary-container: #FEF7DC`, `secondary-container: #EEF2FF`) for type badges, status pills, and category icons.

## Typography
- **Display / Numbers**: `Plus Jakarta Sans` (clean geometric numerals with `tabular-nums`)
- **Body / Chinese Copy**: `Noto Sans SC` (crisp, balanced CJK legibility)

## Elevation & Depth
- **Flat Canvas (`bg-background`)**: `#F8F9FB` base viewport.
- **Floating Card (`bg-surface border border-border rounded-2xl`)**: Crisp white cards with subtle 1px `#E8ECF2` borders and ultra-soft shadow (`shadow-sm`).
- **Interactive Pill (`rounded-full`)**: Tactile segmented controls, type tags, and quick-action buttons.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-input`, `chip-with-icon`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`

## Do's and Don'ts
- **Do**: Use soft pastel container tokens (`bg-primary-container`, `bg-secondary-container`, `bg-success-container`) for type tags and badges so they feel light and cohesive.
- **Do**: Keep top headers minimal and balanced; place AI insights in a dedicated, friendly card rather than crowding the header.
- **Don't**: Use harsh saturated borders or cramped square boxes for empty states or type tags.
- **Don't**: Introduce hardcoded hex values or generic Tailwind color classes (`bg-blue-500`, `text-gray-600`).
